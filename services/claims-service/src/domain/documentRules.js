// BR-23 claim document upload rules and identifier masking. Pure.
import { DOCUMENT_TYPES } from './requiredDocuments.js';

export const MAX_DOCUMENT_BYTES = 10 * 1024 * 1024;
export const MAX_DOCUMENTS_PER_CLAIM = 15;

/** Detect the real content type from magic bytes (never trust the extension or the browser). */
export function detectContentType(buffer) {
  if (!buffer || buffer.length < 4) return null;
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer[0] === 0x89 && buffer.subarray(1, 4).toString('latin1') === 'PNG') return 'image/png';
  return null;
}

const EXT = { 'application/pdf': ['.pdf'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/png': ['.png'] };

/** Returns null when the upload is allowed, else { rule?, status, message }. */
export function documentUploadViolation({ claim, userId, file, documentType, maxBytes = MAX_DOCUMENT_BYTES }) {
  if (!claim || String(claim.userId) !== String(userId)) return { status: 404, message: 'Claim not found' };
  if (claim.status !== 'DOCUMENTS_PENDING') return { status: 409, rule: 'BR-23', message: `Documents can only be added while the claim is waiting for documents (it is ${claim.status})` };
  if (!DOCUMENT_TYPES[documentType]) return { status: 400, message: `Unknown document type ${documentType}` };
  if (!file?.buffer?.length) return { status: 400, message: 'A file is required' };
  if (file.size > maxBytes) return { status: 413, message: `File exceeds the ${Math.round(maxBytes / 1048576)} MB limit` };
  if ((claim.supportingDocuments?.length || 0) >= MAX_DOCUMENTS_PER_CLAIM) return { status: 422, rule: 'BR-23', message: `A claim can have at most ${MAX_DOCUMENTS_PER_CLAIM} documents` };
  const type = detectContentType(file.buffer);
  if (!type) return { status: 422, rule: 'BR-23', message: 'Only PDF, JPEG or PNG files are accepted' };
  const name = String(file.originalname || '').toLowerCase();
  if (!EXT[type].some((e) => name.endsWith(e))) return { status: 422, rule: 'BR-23', message: `The file content is ${type} but the name "${file.originalname}" does not match` };
  return null;
}

export function sanitizeFileName(name) {
  const base = String(name || 'document').split(/[\\/]/).pop().replace(/[^\w.\- ()]/g, '_').trim();
  return base.slice(-120) || 'document';
}

const keepLast4 = (s) => {
  const chars = s.replace(/\s/g, '');
  return `${'X'.repeat(Math.max(0, chars.length - 4))}${chars.slice(-4)}`;
};

/**
 * BR-23: mask government identifiers so only the last 4 characters survive:
 * Aadhaar (12 digits, optionally spaced), PAN (ABCDE1234F), passport (A1234567),
 * long account / card-like numbers (12-19 digits).
 */
export function maskIdentifiers(text) {
  if (!text) return text;
  return String(text)
    .replace(/\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, (m) => keepLast4(m.replace(/-/g, '')))
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, keepLast4)
    .replace(/\b[A-Z]\d{7}\b/g, keepLast4)
    .replace(/\b\d{13,19}\b/g, keepLast4);
}
