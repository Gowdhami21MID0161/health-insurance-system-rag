import { randomUUID, createHash } from 'node:crypto';
import multer from 'multer';
import {
  config, serviceClient, audit, paginate, notify, logger,
  NotFound, RuleViolation, AppError, BadRequest, Conflict,
} from '@ims/common';
import { Claim, nextSequence } from './models/Claim.js';
import { claimViolation, claimNumber, documentCoverageIssue, documentCoverageIssues } from './domain/eligibility.js';
import { transition, TransitionError } from './domain/stateMachine.js';
import { reopenViolation, reopenPatch, claimUpdate } from './domain/resubmission.js';
import { requiredDocumentsFor, missingDocuments, DOCUMENT_TYPES } from './domain/requiredDocuments.js';
import { documentUploadViolation, detectContentType, sanitizeFileName, MAX_DOCUMENT_BYTES } from './domain/documentRules.js';
import { precheck } from './domain/assessment.js';
import { analyzeDocument } from './ai/documentAnalyzer.js';
import { runAssessment } from './ai/claimAssessor.js';
import { getLlm } from './ai/llm.js';
import { getStorage } from './storage.js';
import { predictForClaim, modelSummary, retrain, patterns } from './ai/approvalService.js';
import { amountTier } from './domain/requiredDocuments.js';
import { CLAIM_HISTORY_RULES } from './domain/assessment.js';

const policies = () => serviceClient(config.services.policy);
const users = () => serviceClient(config.services.user, { timeoutMs: 5000 });
const MAX_ASSESSMENTS_PER_CLAIM = 10;

async function approvedTotalFor(purchaseId) {
  const [r] = await Claim.aggregate([
    { $match: { purchaseId, status: 'APPROVED' } },
    { $group: { _id: null, total: { $sum: '$approvedAmount' } } },
  ]);
  return r?.total || 0;
}

/** API view of a claim: adds the BR-22 checklist; customers never see storage internals. */
function view(claim, { admin = false } = {}) {
  const json = claim.toJSON ? claim.toJSON() : { ...claim };
  json.requiredDocuments = requiredDocumentsFor(json.claimType, (json.supportingDocuments || []).map((d) => d.documentType), json.amount);
  json.supportingDocuments = (json.supportingDocuments || []).map(({ blobName, contentHash, _id, ...d }) => (admin ? { ...d, blobName } : d));
  if (json.aiAssessment && !admin) { // BR-29: the advisory model is for the claims team only
    const { approvalModel, modelFeatures, ...rest } = json.aiAssessment;
    json.aiAssessment = rest;
  }
  delete json.assessmentCount;
  return json;
}

function receiveFile(req, res) {
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_DOCUMENT_BYTES, files: 1, fields: 3 } }).single('file');
  return new Promise((resolve, reject) => upload(req, res, (err) => {
    if (!err) return resolve();
    if (err.code === 'LIMIT_FILE_SIZE') return reject(new AppError(413, 'PAYLOAD_TOO_LARGE', `File exceeds the ${MAX_DOCUMENT_BYTES / 1048576} MB limit`));
    return reject(BadRequest(`Upload failed: ${err.message}`));
  }));
}

async function loadParties(purchaseId, userId) {
  const [customer, purchase] = await Promise.all([
    users().get(`/internal/users/${userId}`).catch((err) => { logger.warn({ err: err.message }, 'Claim agent: profile unavailable'); return null; }),
    policies().get(`/internal/purchases/${purchaseId}`).catch((e) => { if (e.status === 404) return null; throw e; }),
  ]);
  return { customer, purchase };
}

function storageUnavailable(err) {
  logger.error({ err: err.message, storage: getStorage().name }, 'Claim document storage failed');
  throw new AppError(503, 'STORAGE_UNAVAILABLE', 'Document storage is unavailable right now. Please try again in a few minutes.');
}

async function sendFile(res, claim, docId) {
  const doc = claim.supportingDocuments.find((d) => d.id === docId);
  if (!doc) throw NotFound('Document not found');
  const buffer = await getStorage().get(doc.blobName).catch(storageUnavailable);
  res.set('Content-Type', doc.contentType);
  res.set('Content-Disposition', `inline; filename="${doc.fileName.replace(/"/g, '')}"`);
  res.set('Cache-Control', 'private, no-store');
  res.send(buffer);
}

async function assess(claim) {
  const { customer, purchase } = await loadParties(claim.purchaseId, claim.userId);
  const history = await Claim.find({ purchaseId: claim.purchaseId, _id: { $ne: claim._id } }, { claimNumber: 1, incidentDate: 1, status: 1, amount: 1 }).lean();
  if (!purchase) throw NotFound('Policy purchase not found');
  const approvedTotal = await approvedTotalFor(claim.purchaseId);
  const assessment = await runAssessment({ customer, purchase, claim: claim.toObject(), approvedTotal, llm: getLlm(), history });
  const { features, prediction } = await predictForClaim({ claim, purchase, customer, assessment });
  return { ...assessment, modelFeatures: features, ...(prediction ? { approvalModel: prediction } : {}) };
}

async function saveClaim(claim) {
  try {
    await claim.save(); // optimistic concurrency: two people can't change the same claim simultaneously
  } catch (err) {
    if (err.name === 'VersionError') throw new AppError(409, 'CONCURRENT_UPDATE', 'Claim was modified by someone else. Reload and retry.');
    throw err;
  }
}

const STATUS_MESSAGES = {
  SUBMITTED: (c) => `Claim ${c.claimNumber} has all its documents and was assessed by our claim agent (${c.aiAssessment?.decision?.replace(/_/g, ' ').toLowerCase() || 'assessed'}). Our claims team will now review it.`,
  UNDER_REVIEW: (c) => `Your claim ${c.claimNumber} is now under review by our claims team.`,
  APPROVED: (c) => `Good news! Claim ${c.claimNumber} has been approved for ${c.approvedAmount}. Settlement will be credited within 7 working days.`,
  REJECTED: (c) => `Claim ${c.claimNumber} was rejected. Reason: ${c.rejectionReason}. You can reopen the claim to fix the details or documents and resubmit it.`,
};

const ruleError = (v) => (v.status === 404 ? NotFound(v.message) : new AppError(v.status || 422, v.status === 409 ? 'INVALID_STATE' : 'BUSINESS_RULE_VIOLATION', v.message, v.rule ? { rule: v.rule } : undefined));

async function applyTransition(req, res, to, extra = {}) {
  const claim = await Claim.findById(req.params.id);
  if (!claim) throw NotFound('Claim not found');
  let patch;
  try {
    patch = transition(claim, to, { actorId: req.user.id, actorRole: req.user.role, note: req.body?.note, ...extra });
  } catch (err) {
    if (err instanceof TransitionError) {
      throw err.rule === 'BR-12' ? new AppError(409, 'INVALID_STATE_TRANSITION', err.message, { rule: err.rule }) : RuleViolation(err.rule, err.message);
    }
    throw err;
  }
  const { timelineEntry, ...fields } = patch;
  Object.assign(claim, fields);
  claim.timeline.push(timelineEntry);
  await saveClaim(claim);
  audit(`CLAIM_${to}`, { claimId: claim.id, claimNumber: claim.claimNumber });
  notify({ // BR-14
    userId: claim.userId, type: `CLAIM_${to}`, title: `Claim ${claim.claimNumber}: ${to.replace('_', ' ').toLowerCase()}`,
    message: STATUS_MESSAGES[to](claim), metadata: { claimId: claim.id },
  });
  res.json(view(claim, { admin: true }));
}

export const handlers = {
  /** BR-35: claim counts by status and the oldest claims waiting for the claims team (admin chatbot). */
  async internalClaimsQueue(req, res) {
    const counts = Object.fromEntries((await Claim.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }])).map((r) => [r._id, r.n]));
    const waiting = await Claim.find({ status: { $in: ['SUBMITTED', 'UNDER_REVIEW'] } }).sort({ createdAt: 1 }).limit(10);
    res.json({ counts, waiting: waiting.map((c) => view(c, { admin: true })) });
  },
  /** BR-33: a customer's claims for their chatbot (newest first, at most 50). */
  async internalListUserClaims(req, res) {
    res.json((await Claim.find({ userId: req.params.userId }).sort({ createdAt: -1 }).limit(50)).map((c) => view(c)));
  },

  /** BR-33: one claim by its claim number, for the customer chatbot (ownership is checked by the caller). */
  async internalGetClaimByNumber(req, res) {
    const claim = await Claim.findOne({ claimNumber: req.params.claimNumber });
    if (!claim) throw NotFound('Claim not found');
    res.json(view(claim));
  },

  async submitClaim(req, res) {
    const { purchaseId, claimType, incidentDate, amount, description, documents = [] } = req.body;
    const purchase = await policies().get(`/internal/purchases/${purchaseId}`).catch((e) => {
      if (e.status === 404) return null;
      throw e;
    });
    const approvedTotal = purchase ? await approvedTotalFor(purchase.id) : 0;
    const v = claimViolation({ purchase, userId: req.user.id, incidentDate, amount, approvedTotal });
    if (v?.status === 404) throw NotFound(v.message);
    if (v) throw RuleViolation(v.rule, v.message);
    const customer = await users().get(`/internal/users/${req.user.id}`).catch(() => null);
    if (!customer) throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Your KYC status could not be checked right now. Please try again shortly.');
    if (customer.kycStatus !== 'VERIFIED') throw RuleViolation('BR-26', 'Complete your KYC (photo ID and address proof) before filing a claim.');

    const now = new Date();
    const claim = await Claim.create({
      claimNumber: claimNumber(await nextSequence(`claim-${now.getUTCFullYear()}`), now),
      userId: req.user.id,
      purchaseId: purchase.id,
      policyNumber: purchase.policyNumber,
      policyName: purchase.policyName,
      claimType, incidentDate, amount, description, documents,
      status: 'DOCUMENTS_PENDING',
      timeline: [{ status: 'DOCUMENTS_PENDING', at: now, actorId: req.user.id, actorRole: req.user.role, note: 'Claim opened. Waiting for supporting documents.' }],
    });
    audit('CLAIM_OPENED', { claimId: claim.id, amount });
    const needed = requiredDocumentsFor(claimType, [], amount).filter((d) => d.required).map((d) => d.label.toLowerCase());
    notify({ // BR-22: tell the customer exactly what to upload
      userId: req.user.id, type: 'CLAIM_DOCUMENTS_PENDING', title: `Claim ${claim.claimNumber}: documents needed`,
      message: `Your ${claimType.replace(/_/g, ' ').toLowerCase()} claim for ${amount} on policy ${purchase.policyNumber} is open. Please upload: ${needed.join(', ')}.`,
      metadata: { claimId: claim.id },
    });
    res.status(201).json(view(claim));
  },

  async listMyClaims(req, res) {
    res.json((await Claim.find({ userId: req.user.id }).sort({ createdAt: -1 })).map((c) => view(c)));
  },

  async getMyClaim(req, res) {
    const claim = await Claim.findOne({ _id: req.params.id, userId: req.user.id });
    if (!claim) throw NotFound('Claim not found');
    res.json(view(claim));
  },

  // ------------------------------------------------------------ fix and resubmit (CL-15, BR-32)
  async updateMyClaim(req, res) {
    const claim = await Claim.findOne({ _id: req.params.id, userId: req.user.id });
    if (!claim) throw NotFound('Claim not found');
    const purchase = await policies().get(`/internal/purchases/${claim.purchaseId}`).catch((e) => { if (e.status === 404) return null; throw e; });
    const approvedTotal = purchase ? await approvedTotalFor(purchase.id) : 0;
    const { violation, changes, summary } = claimUpdate({ claim, userId: req.user.id, body: req.body, purchase, approvedTotal });
    if (violation) throw ruleError(violation);
    if (!Object.keys(changes).length) return res.json(view(claim));
    Object.assign(claim, changes);
    claim.timeline.push({ status: claim.status, at: new Date(), actorId: req.user.id, actorRole: 'CUSTOMER', note: `Claim details updated by the customer: ${summary}.`.slice(0, 1000) }); // BR-14
    await saveClaim(claim);
    audit('CLAIM_UPDATED', { claimId: claim.id, fields: Object.keys(changes) });
    res.json(view(claim));
  },

  async reopenMyClaim(req, res) {
    const claim = await Claim.findOne({ _id: req.params.id, userId: req.user.id });
    const v = reopenViolation({ claim, userId: req.user.id });
    if (v) throw ruleError(v);
    transition(claim, 'DOCUMENTS_PENDING', { actorId: req.user.id, actorRole: 'CUSTOMER' }); // BR-12 guard
    const { fields, timelineEntry } = reopenPatch(claim, { actorId: req.user.id });
    Object.assign(claim, fields);
    claim.timeline.push(timelineEntry);
    await saveClaim(claim);
    audit('CLAIM_REOPENED', { claimId: claim.id, reopenCount: claim.reopenCount });
    notify({ // BR-14
      userId: claim.userId, type: 'CLAIM_REOPENED', title: `Claim ${claim.claimNumber} reopened`,
      message: `You reopened claim ${claim.claimNumber}. Correct the details or documents, then run the AI assessment again to resubmit it to our claims team.`,
      metadata: { claimId: claim.id },
    });
    res.json(view(claim));
  },

  // ------------------------------------------------------------ claim agent (CL-13)
  async claimPrecheck(req, res) {
    const { customer, purchase } = await loadParties(req.query.purchaseId, req.user.id);
    if (!purchase || String(purchase.userId) !== String(req.user.id)) throw NotFound('Policy purchase not found');
    const approvedTotal = await approvedTotalFor(purchase.id);
    res.json(precheck({ customer: customer || { name: req.user.name }, purchase, approvedTotal, claimType: req.query.claimType }));
  },

  async uploadClaimDocument(req, res) {
    await receiveFile(req, res);
    const claim = await Claim.findById(req.params.id);
    const documentType = req.body?.documentType;
    const v = documentUploadViolation({ claim, userId: req.user.id, file: req.file, documentType });
    if (v?.status === 404) throw NotFound(v.message);
    if (v?.rule) throw new AppError(v.status, v.status === 409 ? 'INVALID_STATE' : 'BUSINESS_RULE_VIOLATION', v.message, { rule: v.rule });
    if (v) throw new AppError(v.status, v.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST', v.message);

    const contentHash = createHash('sha256').update(req.file.buffer).digest('hex');
    const dup = claim.supportingDocuments.find((d) => d.contentHash === contentHash);
    if (dup) throw Conflict(`This file was already uploaded as "${dup.fileName}".`);
    const id = randomUUID();
    const fileName = sanitizeFileName(req.file.originalname);
    const contentType = detectContentType(req.file.buffer);
    const blobName = `${claim.id}/${id}-${fileName}`;
    const storage = getStorage();
    await storage.put(blobName, req.file.buffer, contentType).catch(storageUnavailable);
    const { analysis, pageCount, textPreview } = await analyzeDocument({ buffer: req.file.buffer, contentType, declaredType: documentType, llm: getLlm() });
    // BR-10: flag a treatment date outside the coverage period right away, before any AI assessment
    const purchase = await policies().get(`/internal/purchases/${claim.purchaseId}`).catch(() => null);
    const coverageIssue = documentCoverageIssue({ doc: { fileName: sanitizeFileName(req.file.originalname), analysis }, purchase });
    if (coverageIssue) { analysis.coverageIssue = coverageIssue; analysis.redFlags = [...(analysis.redFlags || []), coverageIssue]; }
    const doc = { id, documentType, fileName, contentType, sizeBytes: req.file.size, blobName, contentHash, pageCount, textPreview, uploadedAt: new Date(), analysis };
    // Atomic append: only while still waiting for documents and under the per-claim limit (BR-23).
    const updated = await Claim.findOneAndUpdate(
      { _id: claim.id, userId: req.user.id, status: 'DOCUMENTS_PENDING', 'supportingDocuments.14': { $exists: false } },
      { $push: { supportingDocuments: doc } },
      { new: true },
    );
    if (!updated) {
      await storage.delete(blobName).catch(() => {});
      throw new AppError(409, 'INVALID_STATE', 'The claim changed while the document was being processed. Reload and try again.');
    }
    audit('CLAIM_DOCUMENT_UPLOADED', { claimId: claim.id, documentId: id, documentType, detectedType: analysis.detectedType, analyzer: analysis.analyzer, sizeBytes: req.file.size });
    res.status(201).json(view(updated));
  },

  async getMyClaimDocument(req, res) {
    const claim = await Claim.findOne({ _id: req.params.id, userId: req.user.id });
    if (!claim) throw NotFound('Claim not found');
    await sendFile(res, claim, req.params.docId);
  },

  async removeClaimDocument(req, res) {
    const claim = await Claim.findOne({ _id: req.params.id, userId: req.user.id });
    if (!claim) throw NotFound('Claim not found');
    if (claim.status !== 'DOCUMENTS_PENDING') throw new AppError(409, 'INVALID_STATE', 'Documents can only be removed while the claim is waiting for documents', { rule: 'BR-23' });
    const doc = claim.supportingDocuments.find((d) => d.id === req.params.docId);
    if (!doc) throw NotFound('Document not found');
    const updated = await Claim.findOneAndUpdate({ _id: claim.id, status: 'DOCUMENTS_PENDING' }, { $pull: { supportingDocuments: { id: doc.id } } }, { new: true });
    if (!updated) throw new AppError(409, 'INVALID_STATE', 'The claim changed. Reload and try again.');
    await getStorage().delete(doc.blobName).catch((err) => logger.warn({ err: err.message }, 'Claim document blob delete failed'));
    audit('CLAIM_DOCUMENT_REMOVED', { claimId: claim.id, documentId: doc.id });
    res.json(view(updated));
  },

  async assessMyClaim(req, res) {
    const claim = await Claim.findOne({ _id: req.params.id, userId: req.user.id });
    if (!claim) throw NotFound('Claim not found');
    if (claim.status !== 'DOCUMENTS_PENDING') throw new AppError(409, 'INVALID_STATE', `This claim was already submitted (status ${claim.status})`, { rule: 'BR-12' });
    const missing = missingDocuments(claim.claimType, claim.supportingDocuments.map((d) => d.documentType), claim.amount);
    if (missing.length) throw RuleViolation('BR-22', `Please upload these documents first: ${missing.map((t) => DOCUMENT_TYPES[t].label).join(', ')}`);
    const coveragePurchase = await policies().get(`/internal/purchases/${claim.purchaseId}`).catch(() => null);
    const outside = documentCoverageIssues({ docs: claim.supportingDocuments, purchase: coveragePurchase });
    if (outside.length) { // BR-10: never send out-of-period documents to the AI; the claim stays DOCUMENTS_PENDING
      throw RuleViolation('BR-10', `Not sent for assessment. ${outside.map((o) => o.message).join(' ')} Remove ${outside.length > 1 ? 'these documents' : 'this document'} and upload the right one.`);
    }
    if (claim.assessmentCount >= MAX_ASSESSMENTS_PER_CLAIM) throw new AppError(429, 'TOO_MANY_REQUESTS', 'This claim has been assessed many times. Contact support if you need help.');

    const assessment = await assess(claim);
    claim.aiAssessment = assessment;
    claim.assessmentCount += 1;
    if (assessment.decision === 'NEEDS_MORE_INFO') {
      const why = assessment.checks.filter((c) => c.outcome).map((c) => c.detail).join(' ');
      claim.timeline.push({ status: 'DOCUMENTS_PENDING', at: new Date(), actorId: req.user.id, actorRole: 'AI_AGENT', note: `AI assessment: more information needed. ${why}`.slice(0, 1000) });
    } else {
      const label = assessment.decision.replace(/_/g, ' ').toLowerCase();
      const { timelineEntry, ...fields } = transition(claim, 'SUBMITTED', {
        actorId: req.user.id, actorRole: 'AI_AGENT',
        note: `AI assessment: ${label}${assessment.decision === 'ELIGIBLE' ? `, estimated payable ${assessment.recommendedAmount}` : ''}. Sent to the claims team for the final decision.`,
      });
      Object.assign(claim, fields);
      claim.timeline.push(timelineEntry);
    }
    await saveClaim(claim);
    audit('CLAIM_AI_ASSESSED', { claimId: claim.id, decision: assessment.decision, recommendedAmount: assessment.recommendedAmount, engine: assessment.engine });
    if (claim.status === 'SUBMITTED') {
      notify({ userId: claim.userId, type: 'CLAIM_SUBMITTED', title: `Claim ${claim.claimNumber} submitted`, message: STATUS_MESSAGES.SUBMITTED(claim), metadata: { claimId: claim.id } });
    }
    res.json(view(claim));
  },

  // ------------------------------------------------------------ admin
  async adminListClaims(req, res) {
    const filter = req.query.status ? { status: req.query.status } : {};
    // newest first, so new claims are at the top of the admin queue
    const page = await paginate(Claim, filter, req.query, { sort: { createdAt: -1 } });
    res.json({ ...page, items: page.items.map((c) => view(c, { admin: true })) });
  },

  async adminGetClaim(req, res) {
    const claim = await Claim.findById(req.params.id);
    if (!claim) throw NotFound('Claim not found');
    res.json(view(claim, { admin: true }));
  },

  async adminGetClaimDocument(req, res) {
    const claim = await Claim.findById(req.params.id);
    if (!claim) throw NotFound('Claim not found');
    audit('CLAIM_DOCUMENT_VIEWED', { claimId: claim.id, documentId: req.params.docId });
    await sendFile(res, claim, req.params.docId);
  },

  async adminReassessClaim(req, res) {
    const claim = await Claim.findById(req.params.id);
    if (!claim) throw NotFound('Claim not found');
    claim.aiAssessment = await assess(claim); // BR-24: refreshes the recommendation only; the status is unchanged
    await saveClaim(claim);
    audit('CLAIM_AI_REASSESSED', { claimId: claim.id, decision: claim.aiAssessment.decision });
    res.json(view(claim, { admin: true }));
  },

  // ------------------------------------------------------------ approval insights (AD-14, BR-27/28/29)
  async adminClaimInsights(req, res) {
    const [model, pattern, open] = await Promise.all([
      modelSummary(),
      patterns(),
      Claim.find({ status: { $in: ['SUBMITTED', 'UNDER_REVIEW', 'DOCUMENTS_PENDING'] }, 'aiAssessment.decision': { $exists: true } }).sort({ createdAt: 1 }).limit(200).lean(),
    ]);
    const approvalList = open.map((c) => ({
      claimId: String(c._id), claimNumber: c.claimNumber, policyName: c.policyName, claimType: c.claimType, amount: c.amount, status: c.status,
      areaType: c.aiAssessment?.approvalModel?.areaType || 'UNKNOWN', tier: amountTier(c.amount).level, aiDecision: c.aiAssessment?.decision || null,
      probability: c.aiAssessment?.approvalModel?.probability ?? 0, band: c.aiAssessment?.approvalModel?.band || 'LOW',
    })).sort((a, b) => b.probability - a.probability);
    res.json({
      model, patterns: pattern, approvalList,
      rules: [
        'BR-26: claims need verified KYC (photo ID + address proof).',
        'BR-27: Tier 1 up to Rs 1,00,000 standard review; Tier 2 up to Rs 5,00,000 senior review + investigation report; Tier 3 above Rs 5,00,000 medical board + investigation report, specialist certificate and cancelled cheque.',
        `BR-28: repeat claims on a policy are allowed. A claim within ${CLAIM_HISTORY_RULES.coolingMonths} months of a previous claim on the same policy is a warning to check it is not the same treatment claimed twice; within ${CLAIM_HISTORY_RULES.reviewMonths} months the history gets a routine look. It never refuses a claim on its own.`,
        'BR-29: the approval model is advisory. Area type (urban / semi-urban / rural) is shown to explain patterns, never to auto-reject.',
      ],
    });
  },

  async adminTrainApprovalModel(req, res) {
    await retrain();
    audit('APPROVAL_MODEL_TRAINED', {});
    res.json(await modelSummary());
  },

  startClaimReview: (req, res) => applyTransition(req, res, 'UNDER_REVIEW'),
  approveClaim: (req, res) => applyTransition(req, res, 'APPROVED', { approvedAmount: req.body.approvedAmount }),
  rejectClaim: (req, res) => applyTransition(req, res, 'REJECTED', { reason: req.body.reason }),

  async claimReport(req, res) {
    const [byStatus, byType, tat, ai] = await Promise.all([
      Claim.aggregate([{ $group: { _id: '$status', count: { $sum: 1 }, claimed: { $sum: '$amount' }, approved: { $sum: { $ifNull: ['$approvedAmount', 0] } } } }]),
      Claim.aggregate([{ $group: { _id: '$claimType', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
      Claim.aggregate([
        { $match: { decidedAt: { $exists: true } } },
        { $group: { _id: null, avgMs: { $avg: { $subtract: ['$decidedAt', '$createdAt'] } } } },
      ]),
      Claim.aggregate([{ $match: { 'aiAssessment.decision': { $exists: true } } }, { $group: { _id: '$aiAssessment.decision', count: { $sum: 1 } } }]),
    ]);
    const s = Object.fromEntries(byStatus.map((x) => [x._id, x]));
    const approved = s.APPROVED?.count || 0;
    const rejected = s.REJECTED?.count || 0;
    res.json({
      byStatus: Object.fromEntries(byStatus.map((x) => [x._id, x.count])),
      totalClaimed: byStatus.reduce((a, x) => a + x.claimed, 0),
      totalApprovedAmount: s.APPROVED?.approved || 0,
      approvalRatePct: approved + rejected ? Math.round((approved / (approved + rejected)) * 1000) / 10 : 0,
      pendingCount: (s.SUBMITTED?.count || 0) + (s.UNDER_REVIEW?.count || 0),
      awaitingDocumentsCount: s.DOCUMENTS_PENDING?.count || 0,
      aiDecisions: Object.fromEntries(ai.map((x) => [x._id, x.count])),
      avgDecisionHours: tat[0] ? Math.round((tat[0].avgMs / 3_600_000) * 10) / 10 : null,
      byType: byType.map((x) => ({ type: x._id, count: x.count })),
    });
  },
};
