// KYC handlers (CL-14, AD-13). Orchestration only; verification rules live in domain/kyc.js (BR-25).
import { randomUUID, createHash } from 'node:crypto';
import multer from 'multer';
import { audit, notify, logger, NotFound, Conflict, AppError, BadRequest, RuleViolation } from '@ims/common';
import { User } from '../models/User.js';
import {
  KYC_DOCUMENT_TYPES, MAX_KYC_BYTES, kycUploadViolation, detectContentType, verifyKycDocument, kycOverview, applyReviewToDocuments,
} from '../domain/kyc.js';
import { getKycStorage, documentText, kycGuidelines } from './io.js';

function receiveFile(req, res) {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_KYC_BYTES, files: 1, fields: 3 } }).single('file');
  return new Promise((resolve, reject) => upload(req, res, (err) => {
    if (!err) return resolve();
    if (err.code === 'LIMIT_FILE_SIZE') return reject(new AppError(413, 'PAYLOAD_TOO_LARGE', `File exceeds the ${MAX_KYC_BYTES / 1048576} MB limit`));
    return reject(BadRequest(`Upload failed: ${err.message}`));
  }));
}

const sanitizeFileName = (name) => (String(name || 'document').split(/[\\/]/).pop().replace(/[^\w.\- ()]/g, '_').trim().slice(-120) || 'document');
function storageDown(err) {
  logger.error({ err: err.message, storage: getKycStorage().name }, 'KYC storage failed');
  throw new AppError(503, 'STORAGE_UNAVAILABLE', 'Document storage is unavailable right now. Please try again in a few minutes.');
}

/** API view: KYC record without storage internals. */
export function kycView(user) {
  const k = user.kyc || {};
  const docs = (k.documents || []).map((d) => ({
    id: d.id, documentType: d.documentType, fileName: d.fileName, contentType: d.contentType, sizeBytes: d.sizeBytes,
    uploadedAt: d.uploadedAt, status: d.status, score: d.score, maskedNumber: d.maskedNumber || null,
    extracted: d.extracted || {}, checks: d.checks || [],
  }));
  const overview = kycOverview({ documents: k.documents || [], review: k.review?.decision ? k.review : null, profileAddress: user.address });
  return {
    status: k.status || 'NOT_STARTED', summary: overview.summary, areaType: k.areaType || overview.areaType || null,
    city: k.city || overview.city || null, pincode: k.pincode || overview.pincode || null,
    verifiedAt: k.verifiedAt || null, reviewNote: k.review?.note || null,
    requirements: overview.requirements, documents: docs, guidelines: k.guidelines || [],
  };
}

/** Recompute the overall status after a change; notify the customer when it changes. */
async function refresh(user, { clearReview = false } = {}) {
  if (clearReview && user.kyc.review?.decision) user.kyc.review = undefined;
  const before = user.kyc.status || 'NOT_STARTED';
  const o = kycOverview({ documents: user.kyc.documents || [], review: user.kyc.review?.decision ? user.kyc.review : null, profileAddress: user.address });
  user.kyc.status = o.status;
  user.kyc.areaType = o.areaType;
  user.kyc.city = o.city;
  user.kyc.pincode = o.pincode;
  user.kyc.verifiedAt = o.status === 'VERIFIED' ? (user.kyc.verifiedAt || new Date()) : undefined;
  user.markModified('kyc');
  await user.save();
  if (before !== o.status) {
    audit('KYC_STATUS_CHANGED', { userId: user.id, from: before, to: o.status });
    notify({ userId: user.id, type: 'KYC_STATUS', title: `KYC ${o.status.replace(/_/g, ' ').toLowerCase()}`, message: o.summary });
  }
  return user;
}

/** BR-25 one-time reconcile: KYC marked VERIFIED without an admin decision (older automatic approvals) goes back to AWAITING_APPROVAL. */
export async function reconcileKycStatuses(log = logger) {
  const users = await User.find({ role: 'CUSTOMER', 'kyc.status': 'VERIFIED', 'kyc.review.decision': { $ne: 'VERIFIED' } });
  for (const user of users) await refresh(user);
  if (users.length) log.info({ count: users.length }, 'KYC: automatic approvals moved to AWAITING_APPROVAL for admin review (BR-25)');
}

async function findCustomer(id) {
  const user = await User.findOne({ _id: id, role: 'CUSTOMER' });
  if (!user) throw NotFound('Customer not found');
  if (!user.kyc) user.kyc = {};
  if (!user.kyc.documents) user.kyc.documents = [];
  return user;
}

async function sendFile(res, user, docId) {
  const doc = (user.kyc?.documents || []).find((d) => d.id === docId);
  if (!doc) throw NotFound('Document not found');
  let buffer;
  try { buffer = await getKycStorage().get(doc.blobName); } catch (err) { storageDown(err); }
  res.setHeader('Content-Type', doc.contentType);
  res.setHeader('Content-Disposition', `inline; filename="${doc.fileName.replace(/"/g, '')}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.send(buffer);
}

export const kycHandlers = {
  async getMyKyc(req, res) {
    res.json(kycView(await findCustomer(req.user.id)));
  },

  async uploadKycDocument(req, res) {
    await receiveFile(req, res);
    const user = await findCustomer(req.user.id);
    const { documentType } = req.body || {};
    const v = kycUploadViolation({ file: req.file, documentType, existingCount: user.kyc.documents.length, kycStatus: user.kyc.status });
    if (v?.rule) throw new AppError(v.status, v.status === 409 ? 'CONFLICT' : 'BUSINESS_RULE_VIOLATION', v.message, { rule: v.rule });
    if (v) throw new AppError(v.status, v.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST', v.message);

    const contentHash = createHash('sha256').update(req.file.buffer).digest('hex');
    const dup = user.kyc.documents.find((d) => d.contentHash === contentHash && d.status !== 'REJECTED'); // a rejected copy may be uploaded again
    if (dup) throw Conflict(`This file was already uploaded as "${dup.fileName}".`);

    const contentType = detectContentType(req.file.buffer);
    const { text, source } = await documentText(req.file.buffer, contentType);
    // BR-25: the rules verify the raw text in memory; only masked results are stored.
    const result = verifyKycDocument({ text, documentType, profile: { name: user.name, dateOfBirth: user.dateOfBirth }, source });

    const id = randomUUID();
    const fileName = sanitizeFileName(req.file.originalname);
    const blobName = `${user.id}/${id}-${fileName}`;
    try { await getKycStorage().put(blobName, req.file.buffer, contentType); } catch (err) { storageDown(err); }

    user.kyc.documents.push({ id, documentType, fileName, contentType, sizeBytes: req.file.size, blobName, contentHash, uploadedAt: new Date(), source, ...result });
    user.kyc.guidelines = await kycGuidelines(KYC_DOCUMENT_TYPES[documentType].label); // RAG evidence
    await refresh(user, { clearReview: true });
    audit('KYC_DOCUMENT_UPLOADED', { userId: user.id, documentId: id, documentType, status: result.status, score: result.score });
    res.status(201).json(kycView(user));
  },

  async getMyKycDocument(req, res) {
    await sendFile(res, await findCustomer(req.user.id), req.params.docId);
  },

  async removeKycDocument(req, res) {
    const user = await findCustomer(req.user.id);
    if (user.kyc.status === 'VERIFIED') throw new AppError(409, 'CONFLICT', 'Your KYC is verified; documents can no longer be removed.', { rule: 'BR-25' });
    const doc = user.kyc.documents.find((d) => d.id === req.params.docId);
    if (!doc) throw NotFound('Document not found');
    user.kyc.documents = user.kyc.documents.filter((d) => d.id !== doc.id);
    await refresh(user);
    await getKycStorage().delete(doc.blobName).catch((err) => logger.warn({ err: err.message }, 'KYC file delete failed'));
    audit('KYC_DOCUMENT_REMOVED', { userId: user.id, documentId: doc.id });
    res.json(kycView(user));
  },

  async adminGetCustomerKyc(req, res) {
    res.json(kycView(await findCustomer(req.params.id)));
  },

  async adminReviewKyc(req, res) {
    const user = await findCustomer(req.params.id);
    const { decision, note } = req.body;
    if (decision === 'REJECTED' && String(note || '').trim().length < 5) throw RuleViolation('BR-25', 'Give a reason (at least 5 characters) when rejecting KYC');
    if (decision === 'VERIFIED' && !user.kyc.documents.length) throw RuleViolation('BR-25', 'KYC cannot be approved without any uploaded document');
    applyReviewToDocuments(user.kyc.documents, decision, note?.trim());
    user.kyc.review = { decision, note: note?.trim() || undefined, at: new Date(), by: req.user.id };
    await refresh(user);
    audit('KYC_REVIEWED', { userId: user.id, decision });
    res.json(kycView(user));
  },

  async adminGetKycDocument(req, res) {
    const user = await findCustomer(req.params.id);
    audit('KYC_DOCUMENT_VIEWED', { userId: user.id, documentId: req.params.docId });
    await sendFile(res, user, req.params.docId);
  },
};
