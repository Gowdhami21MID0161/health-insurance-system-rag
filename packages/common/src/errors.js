import { logger } from './logger.js';
import { requestContext } from './context.js';

export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const BadRequest = (msg = 'Bad request', details) => new AppError(400, 'BAD_REQUEST', msg, details);
export const Unauthorized = (msg = 'Authentication required') => new AppError(401, 'UNAUTHORIZED', msg);
export const Forbidden = (msg = 'You do not have permission to perform this action') => new AppError(403, 'FORBIDDEN', msg);
export const NotFound = (msg = 'Resource not found') => new AppError(404, 'NOT_FOUND', msg);
export const Conflict = (msg = 'Conflict') => new AppError(409, 'CONFLICT', msg);
/** A domain/business rule was violated. `rule` is the BR-xx id from specs/requirements/business-rules.yaml */
export const RuleViolation = (rule, msg) => new AppError(422, 'BUSINESS_RULE_VIOLATION', msg, { rule });

export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// eslint-disable-next-line no-unused-vars
export function errorHandler(err, req, res, next) {
  let e = err;
  if (!(e instanceof AppError)) {
    if (err?.type === 'entity.parse.failed') e = BadRequest('Malformed JSON body');
    else if (err?.type === 'entity.too.large') e = new AppError(413, 'PAYLOAD_TOO_LARGE', 'Request body too large');
    else if (err?.name === 'CastError') e = BadRequest(`Invalid value for ${err.path}`);
    else if (err?.code === 11000) e = Conflict('Duplicate value violates a unique constraint');
    else if (err?.name === 'ValidationError') e = BadRequest('Validation failed', Object.values(err.errors || {}).map((x) => x.message));
    else {
      logger.error({ err }, 'Unhandled error');
      e = new AppError(500, 'INTERNAL_ERROR', 'An unexpected error occurred');
    }
  }
  res.status(e.status).json({
    error: { code: e.code, message: e.message, details: e.details, correlationId: requestContext().correlationId },
  });
}
