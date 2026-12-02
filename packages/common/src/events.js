// Notification dispatch used by every domain service. Best-effort: a
// notification failure must never roll back a business transaction.
// (Production upgrade path: transactional outbox + message broker.)
import { config } from './config.js';
import { logger } from './logger.js';
import { serviceClient } from './http.js';

export async function notify({ userId, type, title, message, channels = ['IN_APP', 'EMAIL'], metadata = {} }) {
  try {
    await serviceClient(config.services.notification, { timeoutMs: 3000 })
      .post('/internal/notifications', { userId: String(userId), type, title, message, channels, metadata });
  } catch (err) {
    logger.warn({ err: { message: err.message, code: err.code }, type }, 'Notification dispatch failed');
  }
}
