// BR-23 document analysis: extract text (PDF) or read the image, then structure it.
// Rule-based extraction always runs; a language model (when configured) refines it and reads images.
import { extractText, getDocumentProxy } from 'unpdf';
import { logger } from '@ims/common';
import { analyzeText, parseDate, parseAmount } from '../domain/documentExtractor.js';
import { maskIdentifiers } from '../domain/documentRules.js';
import { DOCUMENT_TYPES } from '../domain/requiredDocuments.js';

const MAX_TEXT_FOR_MODEL = 12_000;

export async function pdfText(buffer) {
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  try {
    const { totalPages, text } = await extractText(pdf, { mergePages: false });
    return { pageCount: totalPages, text: (Array.isArray(text) ? text : [text]).join('\n\n') };
  } finally {
    await pdf.destroy?.();
  }
}

const SYSTEM = `You are a health-insurance claims document analyst. You receive ONE document a customer uploaded for a claim.
Return ONLY a JSON object with exactly these keys:
{
 "detectedType": one of ${Object.keys(DOCUMENT_TYPES).join(', ')},
 "confidence": number 0..1,
 "summary": one or two plain sentences describing the document,
 "fields": {
   "patientName": string|null, "dateOfBirth": "YYYY-MM-DD"|null, "hospitalName": string|null, "doctorName": string|null,
   "admissionDate": "YYYY-MM-DD"|null, "dischargeDate": "YYYY-MM-DD"|null, "documentDate": "YYYY-MM-DD"|null, "diagnosisDate": "YYYY-MM-DD"|null,
   "diagnosis": string|null, "procedures": string|null, "billTotal": number|null (final payable total in rupees),
   "idNumber": string|null (ONLY the last 4 characters, prefixed with XXXX), "policyNumber": string|null, "accident": boolean
 },
 "redFlags": array of short strings (e.g. signs of cosmetic treatment, alcohol involvement, self-inflicted injury, treatment outside India, altered or inconsistent figures, unreadable sections)
}
Rules: use null when a value is not present - never guess. Dates in Indian documents are day/month/year. Never output a full Aadhaar, PAN or passport number.`;

const clampType = (t, fallback) => (DOCUMENT_TYPES[t] ? t : fallback);
const str = (v, n = 200) => (typeof v === 'string' && v.trim() ? maskIdentifiers(v.trim().slice(0, n)) : null);

// BR-31: a value read by the model is kept only if it can be found in the document text (anti-hallucination).
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
export function groundedValue(key, value, text) {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return true;
  const t = String(text || '').toLowerCase();
  if (key === 'billTotal') return squash(t).includes(String(Math.round(Number(value))));
  if (/Date$|^dateOfBirth$/.test(key)) {
    const [y, m, d] = String(value).split('-');
    const forms = [`${d}/${m}/${y}`, `${+d}/${+m}/${y}`, `${d}-${m}-${y}`, `${d}.${m}.${y}`, String(value)];
    return forms.some((x) => t.includes(x));
  }
  const words = String(value).toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3);
  if (!words.length) return true;
  const hits = words.filter((w) => t.includes(w)).length;
  return hits / words.length >= 0.6;
}

function normalise(model, rules, declaredType, name, text = null) {
  const f = model.fields || {};
  const r = rules.fields || {};
  const raw = {
    patientName: str(f.patientName, 80) || r.patientName || null,
    dateOfBirth: parseDate(f.dateOfBirth) || r.dateOfBirth || null,
    hospitalName: str(f.hospitalName, 120) || r.hospitalName || null,
    doctorName: str(f.doctorName, 80) || r.doctorName || null,
    admissionDate: parseDate(f.admissionDate) || r.admissionDate || null,
    dischargeDate: parseDate(f.dischargeDate) || r.dischargeDate || null,
    documentDate: parseDate(f.documentDate) || r.documentDate || null,
    diagnosisDate: parseDate(f.diagnosisDate) || r.diagnosisDate || null,
    diagnosis: str(f.diagnosis) || r.diagnosis || null,
    procedures: str(f.procedures) || r.procedures || null,
    billTotal: parseAmount(f.billTotal) || r.billTotal || null,
    idNumber: f.idNumber ? maskIdentifiers(String(f.idNumber)).replace(/^.*?(\w{4})$/, 'XXXX$1') : (r.idNumber || null),
    policyNumber: str(f.policyNumber, 40) || r.policyNumber || null,
    accident: Boolean(f.accident) || Boolean(r.accident),
  };
  const unverifiedFields = [];
  const fields = { ...raw };
  if (text) { // text documents: drop model values that are not in the text, keep the rule-based value instead
    for (const [k, v] of Object.entries(raw)) {
      if (k === 'idNumber' || v === r[k]) continue;
      if (!groundedValue(k, v, text)) { unverifiedFields.push(k); fields[k] = r[k] ?? null; }
    }
  }
  const detectedType = clampType(model.detectedType, rules.detectedType || declaredType);
  return {
    status: 'ANALYZED',
    analyzer: name,
    detectedType,
    typeMatches: detectedType === declaredType,
    confidence: Math.max(0, Math.min(1, Number(model.confidence) || 0.5)),
    summary: str(model.summary, 400) || rules.summary,
    fields,
    ...(unverifiedFields.length ? { unverifiedFields } : {}),
    redFlags: [...new Set([...(Array.isArray(model.redFlags) ? model.redFlags.map((x) => str(x, 160)).filter(Boolean) : []), ...(rules.redFlags || [])])].slice(0, 10),
  };
}

/** Analyse one upload. Returns { analysis, pageCount, textPreview }. Never throws for content problems. */
export async function analyzeDocument({ buffer, contentType, declaredType, llm }) {
  let text = '';
  let pageCount = contentType === 'application/pdf' ? 0 : 1;
  if (contentType === 'application/pdf') {
    try { ({ text, pageCount } = await pdfText(buffer)); } catch (err) { logger.warn({ err: err.message }, 'Claim document: PDF text extraction failed'); }
  }
  const masked = maskIdentifiers(text);
  const rules = analyzeText(masked, declaredType);
  const base = { pageCount, textPreview: masked.trim().slice(0, 1500) || null };
  if (!llm) return { ...base, analysis: rules };

  const hasText = rules.status === 'ANALYZED';
  const isImage = contentType.startsWith('image/');
  if (!hasText && !isImage) return { ...base, analysis: rules }; // scanned PDF without text: manual review
  const userContent = hasText
    ? `Declared document type: ${declaredType}\n\nDocument text:\n${masked.slice(0, MAX_TEXT_FOR_MODEL)}`
    : [
      { type: 'text', text: `Declared document type: ${declaredType}. Read this document image.` },
      { type: 'image_url', image_url: { url: `data:${contentType};base64,${buffer.toString('base64')}`, detail: 'high' } },
    ];
  try {
    const model = await llm.json([{ role: 'system', content: SYSTEM }, { role: 'user', content: userContent }], { maxTokens: 900 });
    return { ...base, analysis: normalise(model, rules, declaredType, `${llm.name}${isImage && !hasText ? ' (vision)' : ''}`, hasText ? masked : null) };
  } catch (err) {
    logger.warn({ err: err.message }, 'Claim document: model analysis failed, using rule-based result');
    return { ...base, analysis: { ...rules, analyzer: `rules (model unavailable: ${String(err.message).slice(0, 80)})` } };
  }
}
