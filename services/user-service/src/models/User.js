import mongoose from 'mongoose';
import { toJSONPlugin } from '@ims/common';

const refreshTokenSchema = new mongoose.Schema({
  tokenHash: { type: String, required: true },
  expiresAt: { type: Date, required: true },
}, { _id: false });

// BR-25: one uploaded KYC document. Numbers are stored masked; the original file lives in private storage.
const kycDocumentSchema = new mongoose.Schema({
  id: { type: String, required: true },
  documentType: { type: String, required: true },
  fileName: String,
  contentType: String,
  sizeBytes: Number,
  blobName: String,
  contentHash: String,
  uploadedAt: Date,
  status: { type: String, enum: ['VERIFIED', 'REJECTED', 'MANUAL_REVIEW'] },
  autoStatus: { type: String, enum: ['VERIFIED', 'REJECTED', 'MANUAL_REVIEW'] }, // result of the automatic checks, kept while an admin rejection overrides status
  score: Number,
  maskedNumber: String,
  source: String,
  extracted: mongoose.Schema.Types.Mixed,
  checks: [mongoose.Schema.Types.Mixed],
  proves: [String],
}, { _id: false });

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  phone: { type: String },
  dateOfBirth: { type: Date },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, enum: ['CUSTOMER', 'ADMIN'], default: 'CUSTOMER', index: true },
  status: { type: String, enum: ['ACTIVE', 'BLOCKED'], default: 'ACTIVE', index: true },
  address: { line1: String, city: String, state: String, postalCode: String },
  failedLoginAttempts: { type: Number, default: 0, select: false },
  lockUntil: { type: Date, select: false },
  refreshTokens: { type: [refreshTokenSchema], select: false, default: [] },
  lastLoginAt: Date,
  kyc: {
    status: { type: String, enum: ['NOT_STARTED', 'PENDING', 'AWAITING_APPROVAL', 'VERIFIED', 'REJECTED', 'MANUAL_REVIEW'], default: 'NOT_STARTED', index: true },
    areaType: { type: String, default: null },
    city: String,
    pincode: String,
    verifiedAt: Date,
    review: { decision: String, note: String, at: Date, by: String },
    guidelines: { type: [mongoose.Schema.Types.Mixed], default: [] },
    documents: { type: [kycDocumentSchema], default: [] },
  },
}, { timestamps: true });

userSchema.plugin(toJSONPlugin);
userSchema.set('toJSON', {
  ...userSchema.get('toJSON'),
  transform(doc, ret) {
    ret.id = String(ret._id);
    delete ret._id; delete ret.passwordHash; delete ret.refreshTokens;
    delete ret.failedLoginAttempts; delete ret.lockUntil;
    ret.kycStatus = ret.kyc?.status || 'NOT_STARTED';
    ret.areaType = ret.kyc?.areaType || null;
    delete ret.kyc; // documents are served only through the KYC endpoints
    return ret;
  },
});

export const User = mongoose.model('User', userSchema);
