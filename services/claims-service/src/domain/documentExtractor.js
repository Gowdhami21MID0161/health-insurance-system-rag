// BR-23 rule-based document analysis (offline fallback, and a cross-check for the LLM). Pure.
// Turns the text of a medical document into the same structured shape the LLM analyzer returns.
import { maskIdentifiers } from './documentRules.js';

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, sept: 8, oct: 9, nov: 10, dec: 11 };
const DATE_RE = String.raw`(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{4}-\d{2}-\d{2}|\d{1,2}[ \-](?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]*[ \-,]+\d{4}|(?:jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec)[a-z]* \d{1,2},? \d{4})`;

/** Parse Indian-style dates (DD/MM/YYYY first) into YYYY-MM-DD, or null. */
export function parseDate(raw) {
  if (!raw) return null;
  const s = String(raw).trim().toLowerCase();
  let y; let m; let d;
  let x;
  if ((x = s.match(/^(\d{4})-(\d{2})-(\d{2})$/))) [, y, m, d] = x.map(Number);
  else if ((x = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2,4})$/))) { d = +x[1]; m = +x[2]; y = +x[3]; }
  else if ((x = s.match(/^(\d{1,2})[ -]([a-z]+)[ \-,]+(\d{4})$/))) { d = +x[1]; m = MONTHS[x[2].slice(0, 4)] ?? MONTHS[x[2].slice(0, 3)]; y = +x[3]; if (m === undefined) return null; m += 1; }
  else if ((x = s.match(/^([a-z]+) (\d{1,2}),? (\d{4})$/))) { m = MONTHS[x[1].slice(0, 4)] ?? MONTHS[x[1].slice(0, 3)]; d = +x[2]; y = +x[3]; if (m === undefined) return null; m += 1; }
  else return null;
  if (y < 100) y += 2000;
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

export const parseAmount = (raw) => {
  const n = Number(String(raw || '').replace(/[^\d.]/g, ''));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};

/** Keyword signatures used to recognise what a document is. Order = tie-break priority. */
const SIGNATURES = [
  ['DISCHARGE_SUMMARY', [/discharge summary/, /date of discharge/, /discharge date/, /course in (the )?hospital/, /condition (at|on) discharge/]],
  ['HOSPITAL_BILL', [/final bill/, /hospital bill/, /\binvoice\b/, /grand total/, /net payable/, /bill no/, /itemi[sz]ed/, /room charges/]],
  ['AMBULANCE_BILL', [/ambulance/]],
  ['PHARMACY_BILL', [/pharmacy/, /chemist/, /drug licen[cs]e/]],
  ['PAYMENT_RECEIPT', [/\breceipt\b/, /received with thanks/, /amount received/]],
  ['DIAGNOSTIC_REPORT', [/histopatholog/, /laboratory/, /lab report/, /investigation/, /radiology/, /\bmri\b/, /\bct scan\b/, /x-ray/, /biopsy/, /reference range/, /impression:/]],
  ['DOCTOR_CERTIFICATE', [/this is to certify/, /medical certificate/, /certif(y|ied) that/]],
  ['PRESCRIPTION', [/\brx\b/, /prescription/, /\btab\.?\s/, /\bcap\.?\s/, /twice daily|once daily|\bbd\b|\btds\b|\bod\b/]],
  ['FIR_MLC', [/first information report/, /\bf\.?i\.?r\b/, /medico[- ]legal/, /police station/]],
  ['CANCELLED_CHEQUE', [/cancelled/, /\bifsc\b/, /\bcheque\b/]],
  ['ID_PROOF', [/aadhaa?r/, /unique identification/, /income tax department/, /permanent account number/, /passport/, /driving licen[cs]e/, /government of india/, /\bvid\b/]],
];

export function detectDocumentType(text) {
  const t = String(text || '').toLowerCase();
  let best = { type: 'OTHER', score: 0 };
  for (const [type, patterns] of SIGNATURES) {
    const score = patterns.filter((p) => p.test(t)).length;
    if (score > best.score) best = { type, score };
  }
  return best;
}

const firstMatch = (text, re, group = 1) => {
  const m = text.match(re);
  return m ? m[group].trim() : null;
};
const cleanName = (s) => (s ? s.replace(/\s{2,}/g, ' ').replace(/[^A-Za-z0-9 .']/g, '').replace(/^(mr|mrs|ms|miss|master|shri|smt)\.?\s+/i, '').trim().slice(0, 80) || null : null);
const line = String.raw`[ \t]*[:\-][ \t]*([^\n]{2,200})`;

const EXCLUSION_TERMS = [
  ['cosmetic', /cosmetic|aesthetic|rhinoplasty|liposuction|hair transplant|botox/],
  ['alcohol or drug abuse', /alcohol(ic)? (intoxication|abuse|dependence)|under the influence|drug abuse|substance abuse|de-?addiction/],
  ['self-inflicted injury', /self[- ]inflicted|suicid|self[- ]harm/],
  ['experimental treatment', /experimental|clinical trial|unproven/],
  ['treatment outside India', /treated (abroad|outside india)|hospital[^\n]{0,60}(dubai|singapore|london|usa|thailand)/],
  ['war or nuclear risk', /\bwar\b|nuclear|radioactive contamination/],
];

/** Extract structured fields from document text. All identifiers in the output are masked (BR-23). */
export function extractFields(rawText) {
  const text = String(rawText || '').replace(/\r/g, '');
  const lower = text.toLowerCase();
  const date = (labels) => parseDate(firstMatch(text, new RegExp(`(?:${labels})[ \\t]*[:\\-]?[ \\t]*${DATE_RE}`, 'i')));

  const patientName = cleanName(firstMatch(text, new RegExp(`(?:patient(?:'s)? name|name of (?:the )?patient|patient)${line}`, 'i'))
    || firstMatch(text, new RegExp(`(?:^|\\n)[ \\t]*name${line}`, 'i')));
  const hospitalName = firstMatch(text, /([A-Z][A-Za-z&.' ]{2,60}(?:Hospital|Hospitals|Clinic|Medical Cent(?:re|er)|Nursing Home|Healthcare|Institute of Medical Sciences))/)
    || firstMatch(text, new RegExp(`(?:hospital name|hospital)${line}`, 'i'));
  const doctorName = firstMatch(text, /\b(Dr\.?\s+[A-Z][A-Za-z.]*(?:\s+[A-Z][A-Za-z.]*){0,3})/);

  // Bill totals: prefer explicit grand-total / net-payable labels, then any "total".
  const totals = [...text.matchAll(/(grand total|net payable|net amount|total amount|amount payable|total bill(?: amount)?|bill amount|amount paid|total)[ \t]*(?:\(?(?:rs\.?|inr|₹)\)?)?[ \t]*[:\-]?[ \t]*(?:rs\.?|inr|₹)?[ \t]*([\d,]+(?:\.\d{1,2})?)/gi)]
    .map((m) => ({ label: m[1].toLowerCase(), value: parseAmount(m[2]) })).filter((x) => x.value);
  const strong = totals.filter((x) => x.label !== 'total');
  const billTotal = strong.length ? Math.max(...strong.map((x) => x.value)) : (totals.length ? totals.at(-1).value : null);

  const diagnosis = firstMatch(text, new RegExp(`(?:final diagnosis|diagnosis|provisional diagnosis|impression)${line}`, 'i'));
  const procedures = firstMatch(text, new RegExp(`(?:procedure(?:s)?(?: done| performed)?|surgery(?: performed)?|operation|treatment given|treatment)${line}`, 'i'));
  const idNumberRaw = firstMatch(text, /\b(\d{4}[ -]?\d{4}[ -]?\d{4}|[A-Z]{5}\d{4}[A-Z]|[A-Z]\d{7}|X{4,}[A-Z0-9]{4})\b/);
  const accident = /\baccident|road traffic|\brta\b|injur(y|ies|ed)|fracture|\bfall\b|fell from|burns?\b|dog bite|assault/.test(lower);

  const redFlags = EXCLUSION_TERMS.filter(([, re]) => re.test(lower)).map(([name]) => `Mentions ${name}`);

  return {
    patientName,
    dateOfBirth: date('date of birth|d\\.?o\\.?b\\.?|birth date'),
    hospitalName: hospitalName ? hospitalName.replace(/\s{2,}/g, ' ').slice(0, 120) : null,
    doctorName,
    admissionDate: date('date of admission|admission date|admitted on|d\\.?o\\.?a\\.?'),
    dischargeDate: date('date of discharge|discharge date|discharged on|d\\.?o\\.?d\\.?'),
    documentDate: date('bill date|invoice date|report date|date of report|dated|date'),
    diagnosisDate: date('date of diagnosis|diagnosed on|diagnosis date'),
    diagnosis: diagnosis ? maskIdentifiers(diagnosis.slice(0, 200)) : null,
    procedures: procedures ? maskIdentifiers(procedures.slice(0, 200)) : null,
    billTotal,
    idNumber: idNumberRaw ? maskIdentifiers(idNumberRaw) : null,
    policyNumber: firstMatch(text, /\b(POL-[A-Z]{2}-\d{4}-\d{4,})\b/),
    accident,
    redFlags,
  };
}

/** Full rule-based analysis of one document's text against what the customer declared it to be. */
export function analyzeText(text, declaredType) {
  const clean = String(text || '').trim();
  if (clean.replace(/\s/g, '').length < 20) {
    return {
      status: 'NEEDS_MANUAL_REVIEW', analyzer: 'rules', detectedType: declaredType, typeMatches: true, confidence: 0,
      summary: 'No readable text was found (it may be a scanned image). The claims team will verify it manually.',
      fields: {}, redFlags: [],
    };
  }
  const { type, score } = detectDocumentType(clean);
  const { redFlags, ...fields } = extractFields(clean);
  const detectedType = score ? type : declaredType;
  const found = Object.entries(fields).filter(([k, v]) => v && k !== 'accident').map(([k]) => k);
  return {
    status: 'ANALYZED',
    analyzer: 'rules',
    detectedType,
    typeMatches: detectedType === declaredType || !score,
    confidence: Math.min(0.9, 0.3 + score * 0.15 + found.length * 0.04),
    summary: `Read ${clean.length} characters; found ${found.length ? found.join(', ') : 'no structured fields'}.`,
    fields,
    redFlags,
  };
}
