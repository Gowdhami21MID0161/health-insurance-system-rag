import mongoose from 'mongoose';
import { toJSONPlugin } from '@ims/common';

const paymentSchema = new mongoose.Schema({
  userId: { type: String, required: true, index: true },
  purchaseId: { type: String, required: true },
  idempotencyKey: { type: String, required: true },
  amount: { type: Number, required: true },
  currency: { type: String, default: 'INR' },
  method: { type: String, enum: ['CARD', 'UPI', 'NETBANKING'], required: true },
  // BR-15: brand + last4 only. There is deliberately no field for PAN or CVV.
  cardBrand: String,
  cardLast4: String,
  upiId: String,
  bankCode: String,
  status: { type: String, enum: ['INITIATED', 'SUCCESS', 'FAILED'], default: 'INITIATED', index: true },
  gateway: String,
  gatewayRef: String,
  failureReason: String,
  reconciliationRequired: { type: Boolean, default: false },
}, { timestamps: true, strict: 'throw' });
paymentSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true });
paymentSchema.index({ purchaseId: 1, createdAt: -1 }); // lookups by purchase
// BR-08: at most one successful payment per purchase. Must be the ONLY index on exactly { purchaseId: 1 }
// (MongoDB rejects two indexes with the same key pattern and different options).
paymentSchema.index({ purchaseId: 1 }, { unique: true, partialFilterExpression: { status: 'SUCCESS' } });
paymentSchema.plugin(toJSONPlugin);

export const Payment = mongoose.model('Payment', paymentSchema);
