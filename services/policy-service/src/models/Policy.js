import mongoose from 'mongoose';
import { toJSONPlugin } from '@ims/common';

const policySchema = new mongoose.Schema({
  code: { type: String, required: true, unique: true, uppercase: true, trim: true },
  name: { type: String, required: true, trim: true },
  category: { type: String, enum: ['INDIVIDUAL', 'FAMILY_FLOATER', 'SENIOR_CITIZEN', 'CRITICAL_ILLNESS', 'TOP_UP'], required: true, index: true },
  description: { type: String, required: true },
  features: [String],
  exclusions: [String],
  ratePerThousand: { type: Number, required: true, min: 0 },
  minSumInsured: { type: Number, required: true },
  maxSumInsured: { type: Number, required: true },
  termOptions: { type: [Number], required: true },
  minAge: { type: Number, required: true },
  maxAge: { type: Number, required: true },
  addOns: [{ _id: false, code: String, name: String, description: String, loadingPct: Number }],
  status: { type: String, enum: ['ACTIVE', 'INACTIVE', 'RETIRED'], default: 'ACTIVE', index: true },
  createdBy: String,
  updatedBy: String,
}, { timestamps: true });
policySchema.index({ name: 'text', description: 'text' });
policySchema.plugin(toJSONPlugin);

export const Policy = mongoose.model('Policy', policySchema);
