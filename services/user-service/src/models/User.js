import mongoose from 'mongoose';
import { toJSONPlugin } from '@ims/common';

const refreshTokenSchema = new mongoose.Schema({
  tokenHash: { type: String, required: true },
  expiresAt: { type: Date, required: true },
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
}, { timestamps: true });

userSchema.plugin(toJSONPlugin);
userSchema.set('toJSON', {
  ...userSchema.get('toJSON'),
  transform(doc, ret) {
    ret.id = String(ret._id);
    delete ret._id; delete ret.passwordHash; delete ret.refreshTokens;
    delete ret.failedLoginAttempts; delete ret.lockUntil;
    return ret;
  },
});

export const User = mongoose.model('User', userSchema);
