// In-process serial ingestion queue with status tracking in MongoDB.
// Production scale-out path: replace with Azure Service Bus / Storage Queue + a worker
// (or an Event Grid "BlobCreated" trigger); the pipeline function stays the same.
import { logger } from '@ims/common';
import { KnowledgeDocument } from '../models/KnowledgeDocument.js';
import { DOCUMENT_STATUS } from '../domain/constants.js';
import { ragConfig } from '../config.js';
import { getProviders } from '../providers/index.js';
import { ingestDocument } from './pipeline.js';

let tail = Promise.resolve();
const queued = new Set();

export function enqueueIngestion(documentId) {
  if (queued.has(documentId)) return;
  queued.add(documentId);
  tail = tail.then(() => runJob(documentId)).catch(() => {}).finally(() => queued.delete(documentId));
}

async function runJob(documentId) {
  const doc = await KnowledgeDocument.findOneAndUpdate(
    { documentId },
    { status: DOCUMENT_STATUS.PROCESSING, error: null, $inc: { ingestionAttempts: 1 } },
    { new: true },
  );
  if (!doc) return; // deleted while queued
  const started = Date.now();
  try {
    const result = await ingestDocument(doc, getProviders(), {
      chunkSize: ragConfig.chunkSize,
      overlap: ragConfig.chunkOverlap,
      log: (x) => logger.info({ documentId, fileName: doc.fileName, ...x }, 'ingestion progress'),
    });
    await KnowledgeDocument.updateOne({ documentId }, { ...result, status: DOCUMENT_STATUS.INDEXED, indexedAt: new Date(), error: null });
    logger.info({ documentId, fileName: doc.fileName, ...result, ms: Date.now() - started }, 'Document indexed');
  } catch (err) {
    logger.error({ documentId, fileName: doc.fileName, err: err.message }, 'Document ingestion failed');
    await KnowledgeDocument.updateOne({ documentId }, { status: DOCUMENT_STATUS.FAILED, error: String(err.message).slice(0, 500) });
  }
}

/** On startup, resume documents left UPLOADED/PROCESSING by a crash or restart. */
export async function resumePendingIngestion() {
  const pending = await KnowledgeDocument.find({ status: { $in: [DOCUMENT_STATUS.UPLOADED, DOCUMENT_STATUS.PROCESSING] } }, { documentId: 1 });
  pending.forEach((d) => enqueueIngestion(d.documentId));
  if (pending.length) logger.info({ count: pending.length }, 'Resumed pending ingestion jobs');
}

export const pendingJobs = () => queued.size;
