import pino from 'pino';
import { config } from './config.js';
import { requestContext } from './context.js';

export const logger = pino({
  level: config.logLevel,
  base: undefined,
  timestamp: pino.stdTimeFunctions.isoTime,
  // Security: never log secrets / PII-heavy fields
  redact: {
    paths: [
      'password', '*.password', 'passwordHash', '*.passwordHash',
      'token', '*.token', '*.accessToken', '*.refreshToken',
      '*.cvv', '*.card', '*.number', 'headers.authorization', '*.headers.authorization',
      'headers["x-internal-key"]', '*.headers["x-internal-key"]',
    ],
    censor: '[REDACTED]',
  },
  mixin() {
    const ctx = requestContext();
    const service = process.env.SERVICE_NAME || 'ims'; // read lazily: set by startService after import
    return ctx.correlationId ? { service, correlationId: ctx.correlationId, userId: ctx.userId } : { service };
  },
});

export function requestLogger(req, res, next) {
  if (/^\/(health|ready)/.test(req.path)) return next(); // probes are too noisy to log
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    const level = res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info';
    logger[level]({ method: req.method, path: req.originalUrl.split('?')[0], status: res.statusCode, ms: Math.round(ms) }, 'request');
  });
  next();
}

/** Structured, append-only audit trail for security-relevant actions. */
export function audit(action, details = {}) {
  const ctx = requestContext();
  logger.info({ audit: true, action, actorId: ctx.userId, actorRole: ctx.role, ...details }, `AUDIT ${action}`);
}
