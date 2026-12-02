import mongoose from 'mongoose';
import { toJSONPlugin } from '@ims/common';

const purchaseSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  policyId: { type: String, required: true, index: true },
  policyName: String,
  category: String,
  quoteId: { type: String, required: true, unique: true }, // a quote can be bought once
  policyNumber: { type: String, unique: true, sparse: true },
  sumInsured: Number,
  termYears: Number,
  totalPremium: Number,
  currency: { type: String, default: 'INR' },
  insuredAge: Number,
  addOns: [String],
  nominee: { name: String, relationship: String },
  status: { type: String, enum: ['PENDING_PAYMENT', 'ACTIVE', 'EXPIRED', 'CANCELLED'], default: 'PENDING_PAYMENT', index: true },
  startDate: Date,
  endDate: Date,
  paymentId: String,
}, { timestamps: true });
purchaseSchema.plugin(toJSONPlugin);

export const Purchase = mongoose.model('Purchase', purchaseSchema);
