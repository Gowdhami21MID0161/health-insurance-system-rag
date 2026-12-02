// MongoDB holds document METADATA only. Original files live in Azure Blob Storage,
// chunks + vectors live in Azure AI Search.
import mongoose from 'mongoose';
import { DOCUMENT_CATEGORIES, PLAN_TYPES, DOCUMENT_STATUS } from '../domain/constants.js';

const knowledgeDocumentSchema = new mongoose.Schema({
  documentId: { type: String, required: true, unique: true },
  fileName: { type: String, required: true, unique: true },
  blobUrl: { type: String, required: true },
  blobName: { type: String, required: true },
  uploadDate: { type: Date, default: Date.now },
  uploadedBy: { type: String, required: true },
  category: { type: String, enum: DOCUMENT_CATEGORIES, required: true, index: true },
  planType: { type: String, enum: [...PLAN_TYPES, null], default: null, index: true },
  status: { type: String, enum: Object.values(DOCUMENT_STATUS), default: DOCUMENT_STATUS.UPLOADED, index: true },
  sizeBytes: Number,
  contentHash: { type: String, required: true, unique: true },
  pageCount: Number,
  chunkCount: Number,
  embeddingModel: String,
  indexedAt: Date,
  error: String,
  ingestionAttempts: { type: Number, default: 0 },
}, { timestamps: true });

knowledgeDocumentSchema.set('toJSON', {
  versionKey: false,
  transform(doc, ret) { delete ret._id; delete ret.contentHash; return ret; },
});

export const KnowledgeDocument = mongoose.model('KnowledgeDocument', knowledgeDocumentSchema);
