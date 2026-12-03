import { randomUUID, createHash } from 'node:crypto';
import multer from 'multer';
import {
  audit, paginate, logger, AppError, BadRequest, NotFound, Conflict, RuleViolation,
} from '@ims/common';
import { ragConfig } from './config.js';
import { getProviders } from './providers/index.js';
import { KnowledgeDocument } from './models/KnowledgeDocument.js';
import { uploadViolation, sanitizeFileName, blobNameFor } from './domain/uploadRules.js';
import { DOCUMENT_STATUS } from './domain/constants.js';
import { enqueueIngestion, pendingJobs } from './ingestion/queue.js';
import { buildUserContext } from './retrieval/userContext.js';
import { answerQuestion } from './retrieval/retriever.js';
import { validateQuestion } from './domain/guardrails.js';

// ---------------------------------------------------------------- helpers
function receiveFile(req, res) {
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: ragConfig.maxUploadBytes, files: 1, fields: 5 },
  }).single('file');
  return new Promise((resolve, reject) => upload(req, res, (err) => {
    if (!err) return resolve();
    if (err.code === 'LIMIT_FILE_SIZE') return reject(new AppError(413, 'PAYLOAD_TOO_LARGE', `File exceeds the ${Math.round(ragConfig.maxUploadBytes / 1048576)} MB limit`));
    return reject(BadRequest(`Upload failed: ${err.message}`));
  }));
}

// Per-user question limit (GPT calls cost money). In-memory; use Redis when running several replicas.
const asked = new Map();
function checkRateLimit(userId) {
  const windowMs = 10 * 60_000;
  const now = Date.now();
  const recent = (asked.get(userId) || []).filter((t) => now - t < windowMs);
  if (recent.length >= ragConfig.questionsPerWindow) {
    throw new AppError(429, 'TOO_MANY_REQUESTS', 'You have asked many questions in a short time. Please wait a few minutes.');
  }
  recent.push(now);
  asked.set(userId, recent);
}

async function findDocument(id) {
  const doc = await KnowledgeDocument.findOne({ documentId: id });
  if (!doc) throw NotFound('Document not found');
  return doc;
}

// ---------------------------------------------------------------- handlers (keyed by operationId)
export const handlers = {
  async askAssistant(req, res) {
    checkRateLimit(req.user.id);
    const providers = getProviders();
    const context = await buildUserContext(req.user);
    const guardrail = validateQuestion(req.body.question, context); // BR-30: before any retrieval or model call
    if (guardrail.blocked) {
      audit('ASSISTANT_GUARDRAIL_BLOCKED', { category: guardrail.category, questionChars: req.body.question.length });
      return res.json({ answer: guardrail.message, grounded: false, citations: [], context, mode: providers.mode, guardrail });
    }
    const result = await answerQuestion({
      question: req.body.question.trim(),
      context,
      filter: req.body.planType ? { planType: req.body.planType } : {},
      providers,
      settings: ragConfig,
    });
    logger.info({ grounded: result.grounded, citations: result.citations.length, ...result.retrieval, questionChars: req.body.question.length }, 'assistant answered');
    const { retrieval, ...answer } = result;
    res.json({ ...answer, context, mode: providers.mode, guardrail });
  },

  async getAssistantContext(req, res) {
    res.json(await buildUserContext(req.user));
  },

  async uploadDocument(req, res) {
    await receiveFile(req, res);
    const { category, planType } = req.body || {};
    const v = uploadViolation({ file: req.file, category, planType: planType || undefined }, { maxBytes: ragConfig.maxUploadBytes });
    if (v?.rule) throw RuleViolation(v.rule, v.message);
    if (v) throw new AppError(v.status, v.status === 413 ? 'PAYLOAD_TOO_LARGE' : 'BAD_REQUEST', v.message);

    const fileName = sanitizeFileName(req.file.originalname);
    const contentHash = createHash('sha256').update(req.file.buffer).digest('hex');
    const dupName = await KnowledgeDocument.findOne({ fileName }, { documentId: 1 });
    if (dupName) throw Conflict(`A document named "${fileName}" already exists. Delete it first or use Re-index.`);
    const dupContent = await KnowledgeDocument.findOne({ contentHash }, { fileName: 1 });
    if (dupContent) throw Conflict(`This file was already uploaded as "${dupContent.fileName}".`);

    const documentId = randomUUID();
    const blobName = blobNameFor(documentId, fileName);
    const { storage } = getProviders();
    const { url } = await storage.put(blobName, req.file.buffer, {
      contentType: 'application/pdf',
      metadata: { documentid: documentId, category, uploadedby: req.user.id },
    });
    let doc;
    try {
      doc = await KnowledgeDocument.create({
        documentId, fileName, blobUrl: url, blobName, uploadDate: new Date(), uploadedBy: req.user.id,
        category, planType: planType || null, status: DOCUMENT_STATUS.UPLOADED, sizeBytes: req.file.size, contentHash,
      });
    } catch (err) {
      await storage.delete(blobName).catch(() => {}); // compensate: no orphan blobs
      throw err;
    }
    audit('KNOWLEDGE_DOCUMENT_UPLOADED', { documentId, fileName, category, planType, sizeBytes: req.file.size });
    enqueueIngestion(documentId);
    res.status(202).json(doc);
  },

  async listDocuments(req, res) {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.category) filter.category = req.query.category;
    res.json(await paginate(KnowledgeDocument, filter, req.query, { sort: { uploadDate: -1 } }));
  },

  async getDocument(req, res) {
    res.json(await findDocument(req.params.id));
  },

  async deleteDocument(req, res) {
    const doc = await findDocument(req.params.id);
    if (doc.status === DOCUMENT_STATUS.PROCESSING) throw Conflict('Document is being indexed. Try again when processing finishes.');
    const { index, storage } = getProviders();
    const removedChunks = await index.deleteByDocument(doc.documentId); // BR-21: vectors
    await storage.delete(doc.blobName); //                                   BR-21: blob
    await KnowledgeDocument.deleteOne({ documentId: doc.documentId }); //    BR-21: metadata
    audit('KNOWLEDGE_DOCUMENT_DELETED', { documentId: doc.documentId, fileName: doc.fileName, removedChunks });
    res.status(204).end();
  },

  async reindexDocument(req, res) {
    const doc = await findDocument(req.params.id);
    if (doc.status === DOCUMENT_STATUS.PROCESSING) throw Conflict('Document is already being indexed');
    doc.status = DOCUMENT_STATUS.UPLOADED;
    doc.error = null;
    await doc.save();
    audit('KNOWLEDGE_DOCUMENT_REINDEX', { documentId: doc.documentId, fileName: doc.fileName });
    enqueueIngestion(doc.documentId);
    res.status(202).json(doc);
  },

  async searchKnowledge(req, res) {
    const { query, category, planType, top = 10 } = req.body;
    const { embedder, index } = getProviders();
    const [vector] = await embedder.embed([query]);
    const results = await index.search({ text: query, vector, filter: { category, planType }, top });
    res.json({
      query,
      results: results.map((r) => ({
        chunkId: r.chunkId, documentId: r.documentId, fileName: r.fileName, pageNumber: r.pageNumber,
        section: r.section, category: r.category, planType: r.planType || undefined, text: r.text,
        score: Math.round((r.relevance || 0) * 10000) / 10000,
      })),
    });
  },

  /** Service-to-service: policy wording for the claims AI assessment (BR-24). */
  async internalRetrievePassages(req, res) {
    const { query, planType, top = 5 } = req.body;
    const { embedder, index } = getProviders();
    const [vector] = await embedder.embed([query]);
    const results = await index.search({ text: query, vector, filter: planType ? { planType } : {}, top });
    res.json({
      query,
      results: results.map((r) => ({
        chunkId: r.chunkId, documentId: r.documentId, fileName: r.fileName, pageNumber: r.pageNumber,
        section: r.section, category: r.category, planType: r.planType || undefined, text: r.text,
        score: Math.round((r.relevance || 0) * 10000) / 10000,
      })),
    });
  },

  async knowledgeStatus(req, res) {
    const p = getProviders();
    const [byStatus, indexStats] = await Promise.all([
      KnowledgeDocument.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      p.index.stats().catch((err) => ({ error: err.message })),
    ]);
    res.json({
      mode: p.mode,
      providers: { storage: p.storage.name, embeddings: p.embedder.name, index: p.index.name, answers: p.answerer.name },
      missingAzureVariables: p.mode !== 'azure' ? ragConfig.missingAzureVars : [],
      documents: Object.fromEntries(byStatus.map((x) => [x._id, x.count])),
      index: indexStats,
      pendingJobs: pendingJobs(),
      settings: { chunkSize: ragConfig.chunkSize, chunkOverlap: ragConfig.chunkOverlap, retrieveTopK: ragConfig.retrieveTopK, answerTopN: ragConfig.answerTopN },
    });
  },
};
