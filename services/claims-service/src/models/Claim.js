import mongoose from 'mongoose';
import { toJSONPlugin } from '@ims/common';

const timelineSchema = new mongoose.Schema({
  status: String, at: Date, actorId: String, actorRole: String, note: String,
}, { _id: false });

const supportingDocumentSchema = new mongoose.Schema({
  id: { type: String, required: true },
  documentType: { type: String, required: true },
  fileName: String,
  contentType: String,
  sizeBytes: Number,
  blobName: String,
  contentHash: String,
  pageCount: Number,
  textPreview: String, // masked (BR-23)
  uploadedAt: Date,
  analysis: { type: mongoose.Schema.Types.Mixed },
}, { _id: false });

const claimSchema = new mongoose.Schema({
  claimNumber: { type: String, required: true, unique: true },
  userId: { type: String, required: true, index: true },
  purchaseId: { type: String, required: true, index: true },
  policyNumber: String,
  policyName: String,
  claimType: { type: String, required: true },
  incidentDate: { type: Date, required: true },
  amount: { type: Number, required: true },
  approvedAmount: Number,
  description: { type: String, required: true },
  documents: [{ _id: false, name: String, url: String }],
  supportingDocuments: { type: [supportingDocumentSchema], default: [] },
  aiAssessment: { type: mongoose.Schema.Types.Mixed },
  assessmentCount: { type: Number, default: 0 },
  status: { type: String, enum: ['DOCUMENTS_PENDING', 'SUBMITTED', 'UNDER_REVIEW', 'APPROVED', 'REJECTED'], default: 'DOCUMENTS_PENDING', index: true },
  rejectionReason: String,
  reopenCount: { type: Number, default: 0 }, // BR-32
  previousIssues: { type: [{ _id: false, id: String, label: String, status: String, detail: String }], default: undefined }, // BR-32
  decidedAt: Date,
  timeline: [timelineSchema],
}, { timestamps: true, optimisticConcurrency: true });
claimSchema.plugin(toJSONPlugin);

const counterSchema = new mongoose.Schema({ _id: String, seq: Number });
export const Counter = mongoose.model('Counter', counterSchema);
export const Claim = mongoose.model('Claim', claimSchema);

export async function nextSequence(name) {
  const c = await Counter.findOneAndUpdate({ _id: name }, { $inc: { seq: 1 } }, { new: true, upsert: true });
  return c.seq;
}
