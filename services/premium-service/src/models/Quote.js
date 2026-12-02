import mongoose from 'mongoose';
import { toJSONPlugin } from '@ims/common';

const quoteSchema = new mongoose.Schema({
  policyId: { type: String, required: true },
  policyName: String,
  category: String,
  userId: { type: String, index: true },
  input: { type: Object, required: true },
  breakdown: { type: Object, required: true },
  totalPremium: { type: Number, required: true },
  currency: { type: String, default: 'INR' },
  expiresAt: { type: Date, required: true },
}, { timestamps: true });
// Auto-purge quotes a day after they expire.
quoteSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 86_400 });
quoteSchema.plugin(toJSONPlugin);

export const Quote = mongoose.model('Quote', quoteSchema);
