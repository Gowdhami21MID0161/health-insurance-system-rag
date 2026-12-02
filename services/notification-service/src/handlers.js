import { config, serviceClient, audit, paginate, paging, logger, NotFound, BadRequest } from '@ims/common';
import { Notification } from './models/Notification.js';
import { channels } from './channels/index.js';
import { visibilityFilter, toInboxItem } from './domain/inbox.js';

const users = () => serviceClient(config.services.user, { timeoutMs: 3000 });

async function deliver(notification) {
  const needsUser = notification.channels.some((c) => c !== 'IN_APP');
  const user = needsUser && notification.userId ? await users().get(`/internal/users/${notification.userId}`).catch(() => null) : null;
  const deliveries = [];
  for (const ch of new Set(['IN_APP', ...notification.channels])) {
    try {
      deliveries.push({ channel: ch, ...(await channels[ch].send({ user, title: notification.title, message: notification.message })) });
    } catch (err) {
      logger.warn({ channel: ch, err: err.message }, 'Channel delivery failed');
      deliveries.push({ channel: ch, status: 'FAILED', reason: err.message });
    }
  }
  notification.deliveries = deliveries;
  await notification.save();
  return notification;
}

export const handlers = {
  async listMyNotifications(req, res) {
    const base = visibilityFilter(req.user);
    const unread = { $and: [base, { readBy: { $ne: req.user.id } }] };
    const filter = req.query.unreadOnly ? unread : base;
    const { page, limit, skip } = paging(req.query);
    const [items, total, unreadCount] = await Promise.all([
      Notification.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
      Notification.countDocuments(filter),
      Notification.countDocuments(unread),
    ]);
    res.json({ items: items.map((n) => toInboxItem(n, req.user.id)), page, limit, total, unreadCount });
  },

  async markNotificationRead(req, res) {
    const n = await Notification.findOneAndUpdate(
      { $and: [{ _id: req.params.id }, visibilityFilter(req.user)] },
      { $addToSet: { readBy: req.user.id } },
      { new: true },
    );
    if (!n) throw NotFound('Notification not found');
    res.json(toInboxItem(n, req.user.id));
  },

  async markAllNotificationsRead(req, res) {
    const r = await Notification.updateMany(
      { $and: [visibilityFilter(req.user), { readBy: { $ne: req.user.id } }] },
      { $addToSet: { readBy: req.user.id } },
    );
    res.json({ updated: r.modifiedCount });
  },

  async adminListNotifications(req, res) {
    res.json(await paginate(Notification, { sentBy: { $exists: true } }, req.query));
  },

  async adminSendNotification(req, res) {
    const { audience, userId, title, message, channels: chans = ['IN_APP'] } = req.body;
    if (audience === 'USER') {
      if (!userId) throw BadRequest('userId is required when audience is USER');
      await users().get(`/internal/users/${userId}`); // 404 if unknown
    }
    const n = await Notification.create({
      audience, userId: audience === 'USER' ? userId : undefined, type: 'ADMIN_MESSAGE', title, message,
      // Broadcasts are in-app only here; bulk email/SMS belongs in a queued campaign job.
      channels: audience === 'USER' ? chans : ['IN_APP'], sentBy: req.user.id,
    });
    await deliver(n);
    audit('NOTIFICATION_SENT', { notificationId: n.id, audience, userId });
    res.status(201).json(n);
  },

  async internalCreateNotification(req, res) {
    const n = await Notification.create({ ...req.body, audience: 'USER', channels: req.body.channels || ['IN_APP'] });
    await deliver(n);
    res.status(201).json(n);
  },
};
