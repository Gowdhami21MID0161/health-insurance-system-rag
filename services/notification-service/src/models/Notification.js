import mongoose from 'mongoose';
import { toJSONPlugin } from '@ims/common';

const notificationSchema = new mongoose.Schema({
  audience: { type: String, enum: ['USER', 'ALL_CUSTOMERS'], default: 'USER', index: true },
  userId: { type: String, index: true },
  type: { type: String, required: true },
  title: { type: String, required: true },
  message: { type: String, required: true },
  channels: { type: [String], default: ['IN_APP'] },
  deliveries: [{ _id: false, channel: String, status: String, reason: String }],
  readBy: { type: [String], default: [] },
  sentBy: String, // admin id for manual notifications; undefined for system events
  metadata: Object,
}, { timestamps: true });
notificationSchema.index({ userId: 1, createdAt: -1 });
notificationSchema.plugin(toJSONPlugin);

export const Notification = mongoose.model('Notification', notificationSchema);
