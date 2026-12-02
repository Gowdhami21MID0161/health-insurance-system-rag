// BR-18: knowledge document upload validation (pure).
import { DOCUMENT_CATEGORIES, PLAN_TYPES } from './constants.js';

const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9 ._()-]{0,150}\.pdf$/i;

/** Returns { status, message } describing the first violation, or null when the upload is acceptable. */
export function uploadViolation({ file, category, planType }, { maxBytes = 20 * 1024 * 1024 } = {}) {
  if (!file?.buffer?.length) return { status: 400, message: 'A PDF file is required (form field "file")' };
  if (file.size > maxBytes) return { status: 413, message: `File exceeds the ${Math.round(maxBytes / 1048576)} MB limit` };
  const name = sanitizeFileName(file.originalname);
  if (!name || !SAFE_NAME.test(name)) return { status: 422, message: 'Only .pdf files with a simple file name are accepted', rule: 'BR-18' };
  if (file.buffer.subarray(0, 5).toString('latin1') !== '%PDF-') return { status: 422, message: 'File content is not a valid PDF', rule: 'BR-18' };
  if (!DOCUMENT_CATEGORIES.includes(category)) return { status: 400, message: `category must be one of ${DOCUMENT_CATEGORIES.join(', ')}` };
  if (planType && !PLAN_TYPES.includes(planType)) return { status: 400, message: `planType must be one of ${PLAN_TYPES.join(', ')}` };
  if (category === 'PLAN_DOCUMENT' && !planType) return { status: 400, message: 'planType is required for PLAN_DOCUMENT uploads' };
  return null;
}

/** Strip any path components and control characters a client may send in the file name. */
export function sanitizeFileName(original = '') {
  return String(original).split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim();
}

/** Blob names are namespaced by documentId so two uploads can never overwrite each other. */
export const blobNameFor = (documentId, fileName) => `${documentId}/${fileName}`;
