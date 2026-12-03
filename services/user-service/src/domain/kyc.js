// BR-25 KYC document verification + BR-26 status. Pure functions: pattern matching, keyword matching,
// name / date-of-birth matching and urban / semi-urban / rural classification of the address.
// A language model never decides KYC; at most it transcribes an image, and the same rules verify the text.

export const MAX_KYC_BYTES = 10 * 1024 * 1024;
export const MAX_KYC_DOCUMENTS = 10;
export const UTILITY_BILL_MAX_AGE_DAYS = 90;
export const MIN_AGE = 18;

/** Accepted KYC documents and what each one proves. */
export const KYC_DOCUMENT_TYPES = Object.freeze({
  AADHAAR: { label: 'Aadhaar card', proves: ['IDENTITY', 'ADDRESS'], hasDob: true, numberLabel: 'Aadhaar number' },
  PAN: { label: 'PAN card', proves: ['IDENTITY'], hasDob: true, numberLabel: 'PAN' },
  PASSPORT: { label: 'Passport', proves: ['IDENTITY', 'ADDRESS'], hasDob: true, numberLabel: 'Passport number' },
  VOTER_ID: { label: 'Voter ID (EPIC)', proves: ['IDENTITY', 'ADDRESS'], hasDob: false, numberLabel: 'EPIC number' },
  DRIVING_LICENCE: { label: 'Driving licence', proves: ['IDENTITY', 'ADDRESS'], hasDob: true, numberLabel: 'Licence number' },
  ADDRESS_PROOF: { label: 'Address proof (utility bill, ration card, bank statement)', proves: ['ADDRESS'], hasDob: false, numberLabel: null },
});

export const REQUIREMENTS = Object.freeze([
  { key: 'IDENTITY', label: 'Photo ID - Aadhaar, PAN, passport, voter ID or driving licence' },
  { key: 'ADDRESS', label: 'Address proof - Aadhaar, passport, voter ID, driving licence, utility bill, ration card or bank statement' },
]);

// ------------------------------------------------------------------ Verhoeff checksum (Aadhaar)
const D = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6], [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1], [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4], [9, 8, 7, 6, 5, 4, 3, 2, 1, 0]];
const P = [[0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2], [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1], [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8]];

export function verhoeffValid(num) {
  const digits = String(num).replace(/\D/g, '');
  if (!digits) return false;
  let c = 0;
  digits.split('').reverse().forEach((ch, i) => { c = D[c][P[i % 8][Number(ch)]]; });
  return c === 0;
}

// ------------------------------------------------------------------ patterns and keywords per document
const SPECS = {
  AADHAAR: {
    number: /\b([2-9]\d{3})[ -]?(\d{4})[ -]?(\d{4})\b/,
    format: '12 digits, not starting with 0 or 1',
    validate: (n) => (verhoeffValid(n) ? null : 'it fails the Aadhaar Verhoeff checksum, so it is not a genuine Aadhaar number'),
    keywords: [/government of india/, /unique identification authority/, /\baadhaa?r\b/, /\buidai\b/, /enrol?ment no/],
    minKeywords: 2,
  },
  PAN: {
    number: /\b([A-Z]{5}\d{4}[A-Z])\b/,
    format: 'AAAAA9999A (5 letters, 4 digits, 1 letter)',
    validate: (n) => (n[3] === 'P' ? null : `its 4th character is "${n[3]}"; an individual's PAN must have "P"`),
    keywords: [/income tax department/, /permanent account number/, /govt\.? of india|government of india/],
    minKeywords: 2,
  },
  PASSPORT: {
    number: /\b([A-PR-WY]\d{7})\b/,
    format: '1 letter followed by 7 digits',
    validate: (n) => (/0{7}/.test(n) ? 'the digits are all zero' : null),
    keywords: [/republic of india/, /\bpassport\b/, /ministry of external affairs/],
    minKeywords: 2,
  },
  VOTER_ID: {
    number: /\b([A-Z]{3}\d{7})\b/,
    format: '3 letters followed by 7 digits',
    validate: () => null,
    keywords: [/election commission of india/, /\belector/, /\bepic\b/],
    minKeywords: 2,
  },
  DRIVING_LICENCE: {
    number: /\b([A-Z]{2}[- ]?\d{2}[- ]?(?:19|20)\d{2}\d{7})\b/,
    format: 'state code + RTO code + year + 7 digits, e.g. KA01 20110012345',
    validate: () => null,
    keywords: [/driving licen[cs]e/, /transport department|motor vehicles?/, /government of|union of india/],
    minKeywords: 2,
  },
  ADDRESS_PROOF: {
    number: null,
    keywords: [/electricity bill/, /water bill/, /gas bill/, /(telephone|broadband|mobile|landline) bill/, /bank statement|account statement/, /ration card/, /rent agreement|lease agreement/, /property tax/, /electricity supply|power distribution/, /civil supplies/],
    minKeywords: 1,
  },
};
const UTILITY = /electricity|water bill|gas bill|telephone|broadband|mobile bill|landline|bank statement|account statement/;

// ------------------------------------------------------------------ extraction
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
export function parseDate(raw) {
  if (!raw) return null;
  const s = String(raw).trim().toLowerCase();
  let x; let d; let m; let y;
  if ((x = s.match(/^(\d{4})-(\d{2})-(\d{2})$/))) [, y, m, d] = x.map(Number);
  else if ((x = s.match(/^(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{4})$/))) { d = +x[1]; m = +x[2]; y = +x[3]; } // Indian documents: DD/MM/YYYY
  else if ((x = s.match(/^(\d{1,2})[ -]([a-z]+)[ \-,]+(\d{4})$/))) { d = +x[1]; m = MONTHS[x[2].slice(0, 4)] ?? MONTHS[x[2].slice(0, 3)]; y = +x[3]; }
  else return null;
  if (!m || m > 12 || d < 1 || d > 31) return null;
  const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return Number.isNaN(Date.parse(iso)) ? null : iso;
}

const DATE = String.raw`(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}|\d{1,2}[ -][A-Za-z]{3,9}[ \-,]+\d{4})`;
const grab = (text, re) => { const m = text.match(re); return m ? m[1].trim() : null; };
const cleanName = (s) => (s ? s.replace(/[^A-Za-z .']/g, ' ').replace(/\s{2,}/g, ' ').trim().slice(0, 80) || null : null);

// PDF text often arrives as one long line; put every known "Label:" on its own line before matching.
const LABELS = ["father's name", "husband's name", "mother's name", 'card holder name', 'consumer name', 'customer name', 'account holder name', 'date of birth', 'year of birth', 'dob', 'gender', 'sex',
  'aadhaar no', 'aadhaar number', 'vid', 'enrolment no', 'pan', 'permanent address', 'present address', 'residential address', 'address', 'passport no', 'place of issue', 'place of birth', 'date of issue',
  'date of expiry', 'nationality', 'epic no', 'dl no', 'valid till', 'validity', 'blood group', 'bill date', 'due date', 'issue date', 'statement date', 'consumer no', 'account no', 'amount due',
  'amount payable', 'units', 'relation', 'family members', 'fair price shop', 'card type', 'ration card no', 'mobile', 'phone', 'signature',
  'son/daughter/wife of', 's/d/w of', 's/o', 'd/o', 'w/o', 'c/o', 'surname', 'given name', 'given names', 'name'];
const LABEL_RE = new RegExp(`(?<=\\s)(${LABELS.map((l) => l.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\s*:`, 'gi');
export const normaliseLines = (text) => String(text || '').replace(LABEL_RE, '\n$1:');

/** Pull the fields every KYC document is checked on. */
export function extractKycFields(text) {
  const t = normaliseLines(text);
  const name = cleanName(grab(t, /(?:^|\n)[ \t]*(?:(?:card ?holder|consumer|customer|account holder|applicant|holder)(?:'s)? )?name[ \t]*[:\-][ \t]*([^\n]{2,80})/i));
  const dobRaw = grab(t, new RegExp(`(?:date of birth|d\\.?\\s?o\\.?\\s?b\\.?)[ \\t]*[:\\-/]?[ \\t]*${DATE}`, 'i'));
  const yob = grab(t, /year of birth[ \t]*[:\-]?[ \t]*((?:19|20)\d{2})/i);
  const rawAddress = grab(t, /(?:^|\n)[ \t]*(?:permanent |residential |present |service |billing )?address[ \t]*[:\-][ \t]*([^\n]{8,250})/i);
  const address = rawAddress ? (rawAddress.match(/^.*?\b[1-9]\d{5}\b/)?.[0] || rawAddress) : null; // an address ends at its PIN code
  const pincode = grab(address || '', /\b([1-9]\d{5})\b/) || grab(t, /(?:pin(?: ?code)?|postal code)[ \t]*[:\-]?[ \t]*([1-9]\d{5})\b/i);
  const documentDate = parseDate(grab(t, new RegExp(`(?:bill date|issue date|date of issue|statement date|statement period ending|dated?)[ \\t]*[:\\-]?[ \\t]*${DATE}`, 'i')));
  return {
    name,
    dateOfBirth: parseDate(dobRaw),
    yearOfBirth: yob ? Number(yob) : null,
    address: address ? address.replace(/\s{2,}/g, ' ').slice(0, 250) : null,
    city: cityFrom(address),
    pincode,
    documentDate,
  };
}

// ------------------------------------------------------------------ name matching
const HONORIFICS = new Set(['mr', 'mrs', 'ms', 'miss', 'master', 'shri', 'smt', 'dr', 'kumari', 'sri']);
const tokens = (s) => String(s || '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter((x) => x.length > 1 && !HONORIFICS.has(x));
/** Same first name and every remaining token of the shorter name present in the longer one (initials allowed). */
export function namesMatch(a, b) {
  const x = tokens(a); const y = tokens(b);
  if (!x.length || !y.length) return null;
  if (x[0] !== y[0]) return false;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.slice(1).every((t) => long.includes(t) || (t.length === 1 && long.some((l) => l.startsWith(t))));
}

// ------------------------------------------------------------------ urban / semi-urban / rural (BR-29 feature)
const URBAN_CITIES = ['mumbai', 'navi mumbai', 'thane', 'delhi', 'new delhi', 'gurugram', 'gurgaon', 'noida', 'ghaziabad', 'faridabad', 'bengaluru', 'bangalore', 'chennai', 'kolkata', 'hyderabad', 'secunderabad', 'pune', 'ahmedabad',
  'jaipur', 'lucknow', 'kanpur', 'nagpur', 'indore', 'bhopal', 'coimbatore', 'kochi', 'cochin', 'mysuru', 'mysore', 'visakhapatnam', 'vizag', 'patna', 'vadodara', 'surat', 'ludhiana', 'chandigarh', 'bhubaneswar', 'madurai', 'mangaluru', 'mangalore', 'nashik', 'rajkot', 'thiruvananthapuram', 'trivandrum', 'vijayawada', 'agra', 'varanasi', 'guwahati', 'dehradun', 'ranchi', 'raipur', 'amritsar', 'jodhpur', 'gwalior', 'hubballi', 'hubli', 'belagavi', 'tiruchirappalli', 'salem'];
const RURAL = /\bvillage\b|\bvill\.?\s|\bgram\b|gram panchayat|\bpanchayat\b|\btaluk\b|\btaluka\b|\btehsil\b|\bmandal\b|\bhobli\b|\bgrama\b|\brural\b|\bp\.?\s?o\.?\s|\bpost office\b/;

export function cityFrom(address) {
  const a = String(address || '').toLowerCase();
  return URBAN_CITIES.find((c) => new RegExp(`\\b${c}\\b`).test(a)) || null;
}

/** URBAN for metro / tier-1 / tier-2 cities, RURAL for village / panchayat / taluk addresses, otherwise SEMI_URBAN (towns). */
export function classifyArea({ address, city } = {}) {
  const text = `${address || ''} ${city || ''}`.toLowerCase().trim();
  if (!text) return null;
  if (RURAL.test(text)) return 'RURAL';
  if (URBAN_CITIES.some((c) => new RegExp(`\\b${c}\\b`).test(text))) return 'URBAN';
  return 'SEMI_URBAN';
}

// ------------------------------------------------------------------ upload rules
export function detectContentType(buffer) {
  if (!buffer || buffer.length < 4) return null;
  if (buffer.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer[0] === 0x89 && buffer.subarray(1, 4).toString('latin1') === 'PNG') return 'image/png';
  return null;
}
const EXT = { 'application/pdf': ['.pdf'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/png': ['.png'] };

/** null when allowed, else { status, rule?, message }. */
export function kycUploadViolation({ file, documentType, existingCount = 0, kycStatus }) {
  if (!KYC_DOCUMENT_TYPES[documentType]) return { status: 400, message: `Unknown KYC document type ${documentType}` };
  if (kycStatus === 'VERIFIED') return { status: 409, rule: 'BR-25', message: 'Your KYC is already verified.' };
  if (!file?.buffer?.length) return { status: 400, message: 'A file is required' };
  if (file.size > MAX_KYC_BYTES) return { status: 413, message: `File exceeds the ${MAX_KYC_BYTES / 1048576} MB limit` };
  if (existingCount >= MAX_KYC_DOCUMENTS) return { status: 422, rule: 'BR-25', message: `At most ${MAX_KYC_DOCUMENTS} KYC documents can be uploaded. Remove one first.` };
  const type = detectContentType(file.buffer);
  if (!type) return { status: 422, rule: 'BR-25', message: 'Only PDF, JPEG or PNG files are accepted' };
  const name = String(file.originalname || '').toLowerCase();
  if (!EXT[type].some((e) => name.endsWith(e))) return { status: 422, rule: 'BR-25', message: `The file content is ${type} but the name "${file.originalname}" does not match` };
  return null;
}

export const maskNumber = (n) => {
  if (!n) return null;
  const c = String(n).replace(/[\s-]/g, '');
  return `${'X'.repeat(Math.max(0, c.length - 4))}${c.slice(-4)}`;
};

/** Masks every identifier pattern so stored text previews never hold full numbers. */
export function maskIdentifiers(text) {
  return String(text || '')
    .replace(/\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/g, (m) => maskNumber(m))
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, maskNumber)
    .replace(/\b[A-Z]\d{7}\b/g, maskNumber)
    .replace(/\b[A-Z]{3}\d{7}\b/g, maskNumber)
    .replace(/\b[A-Z]{2}[- ]?\d{2}[- ]?(?:19|20)\d{2}\d{7}\b/g, maskNumber)
    .replace(/\b\d{9,19}\b/g, maskNumber);
}

// ------------------------------------------------------------------ verification of one document
const check = (id, label, status, detail) => ({ id, label, status, detail });
const DAY = 86_400_000;
const ageOn = (iso, now) => {
  const b = new Date(iso); const o = new Date(now);
  return o.getUTCFullYear() - b.getUTCFullYear() - ((o.getUTCMonth() < b.getUTCMonth() || (o.getUTCMonth() === b.getUTCMonth() && o.getUTCDate() < b.getUTCDate())) ? 1 : 0);
};
const fmt = (iso) => (iso ? iso.split('-').reverse().join('/') : '-');

function keywordHits(type, lower) {
  const spec = SPECS[type];
  return spec.keywords.filter((k) => k.test(lower));
}

/** Which KYC document the text most resembles (keyword matching), for "wrong document" feedback. */
export function detectKycType(text) {
  const lower = String(text || '').toLowerCase();
  let best = { type: null, hits: 0 };
  for (const type of Object.keys(SPECS)) {
    const hits = keywordHits(type, lower).length;
    if (hits >= SPECS[type].minKeywords && hits > best.hits) best = { type, hits };
  }
  return best.type;
}

/**
 * BR-25: verify one KYC document from its text.
 * Returns { status: VERIFIED | REJECTED | MANUAL_REVIEW, score, maskedNumber, extracted, checks, proves }.
 * `source` is 'pdf-text' or 'ai-transcription' (image read by a model: never auto-verified, staff confirm it).
 */
export function verifyKycDocument({ text, documentType, profile = {}, now = new Date(), source = 'pdf-text' }) {
  const spec = SPECS[documentType];
  const meta = KYC_DOCUMENT_TYPES[documentType];
  const raw = String(text || '');
  const lower = raw.toLowerCase();
  const checks = [];
  const extracted = extractKycFields(raw);
  let mandatoryFail = false;
  const fail = (c) => { mandatoryFail = true; checks.push(c); };

  if (raw.replace(/\s/g, '').length < 30) {
    checks.push(check('READABLE', 'Document readable', 'WARN', 'No text could be read from this file (scanned image). A KYC officer will verify it manually.'));
    return { status: 'MANUAL_REVIEW', score: 0, maskedNumber: null, extracted: {}, checks, proves: [] };
  }
  checks.push(check('READABLE', 'Document readable', 'PASS', source === 'ai-transcription' ? 'Text was transcribed from the image by AI; a KYC officer will confirm it.' : 'Text extracted from the PDF.'));

  // 1. keyword matching: issuer wording
  const hits = keywordHits(documentType, lower);
  if (hits.length >= spec.minKeywords) {
    checks.push(check('KEYWORDS', 'Issuer keywords (keyword matching)', 'PASS', `Found ${hits.length} expected phrase(s) for a ${meta.label}: ${hits.map((h) => `"${lower.match(h)[0]}"`).join(', ')}.`));
  } else {
    const looksLike = detectKycType(raw);
    fail(check('KEYWORDS', 'Issuer keywords (keyword matching)', 'FAIL', looksLike && looksLike !== documentType
      ? `This looks like a ${KYC_DOCUMENT_TYPES[looksLike].label}, not a ${meta.label}. Upload it under the right type.`
      : `The wording expected on a ${meta.label} was not found (needs ${spec.minKeywords} of: ${spec.keywords.map((k) => k.source.replace(/\\b|\\|\?|\(|\)|\.\?/g, '')).slice(0, 4).join(', ')}).`));
  }

  // 2. pattern matching: document number format (+ checksum)
  let number = null;
  if (spec.number) {
    const m = raw.toUpperCase().match(spec.number);
    if (!m) {
      fail(check('NUMBER_FORMAT', `${meta.numberLabel} format (pattern matching)`, 'FAIL', `No ${meta.numberLabel} in the format ${spec.format} was found.`));
    } else {
      number = m.slice(1).filter(Boolean).join('').replace(/[\s-]/g, '');
      const problem = spec.validate(number);
      if (problem) fail(check('NUMBER_FORMAT', `${meta.numberLabel} format (pattern matching)`, 'FAIL', `${maskNumber(number)} matches the pattern but ${problem}.`));
      else checks.push(check('NUMBER_FORMAT', `${meta.numberLabel} format (pattern matching)`, 'PASS', `${maskNumber(number)} matches ${spec.format}${documentType === 'AADHAAR' ? ' and passes the Verhoeff checksum' : ''}.`));
      if (!problem && documentType === 'PAN' && profile.name) {
        const surname = tokens(profile.name).slice(-1)[0];
        if (surname && number[4] !== surname[0].toUpperCase()) checks.push(check('PAN_SURNAME', 'PAN 5th character', 'WARN', `The 5th character of a PAN is usually the first letter of the surname ("${surname[0].toUpperCase()}"); this PAN has "${number[4]}".`));
      }
    }
  }

  // 3. name must match the profile
  const nm = namesMatch(extracted.name, profile.name);
  if (nm === true) checks.push(check('NAME_MATCH', 'Name matches profile', 'PASS', `"${extracted.name}" matches the account name "${profile.name}".`));
  else if (documentType === 'ADDRESS_PROOF') checks.push(check('NAME_MATCH', 'Name matches profile', nm === false ? 'WARN' : 'WARN', nm === false ? `The bill is in the name of "${extracted.name}", not "${profile.name}". A family member's bill is accepted after manual review.` : 'No name could be read from this address proof.'));
  else if (nm === false) fail(check('NAME_MATCH', 'Name matches profile', 'FAIL', `The document is in the name of "${extracted.name}" but the account belongs to "${profile.name}".`));
  else fail(check('NAME_MATCH', 'Name matches profile', 'FAIL', 'No "Name:" line could be read from the document.'));

  // 4. date of birth must match the profile, and the person must be an adult
  if (meta.hasDob) {
    const profileDob = profile.dateOfBirth ? new Date(profile.dateOfBirth).toISOString().slice(0, 10) : null;
    if (extracted.dateOfBirth && profileDob) {
      if (extracted.dateOfBirth === profileDob) checks.push(check('DOB_MATCH', 'Date of birth matches profile', 'PASS', `Date of birth ${fmt(extracted.dateOfBirth)} matches the profile.`));
      else fail(check('DOB_MATCH', 'Date of birth matches profile', 'FAIL', `The document shows ${fmt(extracted.dateOfBirth)} but the profile says ${fmt(profileDob)}.`));
    } else if (extracted.yearOfBirth && profileDob) {
      if (Number(profileDob.slice(0, 4)) === extracted.yearOfBirth) checks.push(check('DOB_MATCH', 'Date of birth matches profile', 'PASS', `Year of birth ${extracted.yearOfBirth} matches the profile.`));
      else fail(check('DOB_MATCH', 'Date of birth matches profile', 'FAIL', `Year of birth ${extracted.yearOfBirth} does not match the profile (${profileDob.slice(0, 4)}).`));
    } else {
      checks.push(check('DOB_MATCH', 'Date of birth matches profile', 'WARN', profileDob ? 'No date of birth could be read from the document.' : 'Add your date of birth to the profile to compare it.'));
    }
    if (extracted.dateOfBirth) {
      const age = ageOn(extracted.dateOfBirth, now);
      if (age < MIN_AGE || age > 120) fail(check('AGE', 'Adult policyholder', 'FAIL', `Age ${age} from the document is outside 18-120.`));
    }
  }

  // 5. address with a 6-digit PIN code (pattern matching) for documents that prove address
  if (meta.proves.includes('ADDRESS')) {
    if (extracted.address && extracted.pincode) checks.push(check('ADDRESS', 'Address with PIN code', 'PASS', `Address read: ${extracted.address}.`));
    else if (documentType === 'ADDRESS_PROOF') fail(check('ADDRESS', 'Address with PIN code', 'FAIL', 'No "Address:" with a 6-digit PIN code could be read.'));
    else checks.push(check('ADDRESS', 'Address with PIN code', 'WARN', 'No address with a PIN code was found, so this document proves identity only.'));
  }

  // 6. utility bills / statements must be recent
  if (documentType === 'ADDRESS_PROOF') {
    if (UTILITY.test(lower)) {
      if (!extracted.documentDate) checks.push(check('DOCUMENT_DATE', 'Recent document', 'WARN', 'The bill / statement date could not be read.'));
      else {
        const days = Math.round((new Date(now) - new Date(extracted.documentDate)) / DAY);
        if (days > UTILITY_BILL_MAX_AGE_DAYS) fail(check('DOCUMENT_DATE', 'Recent document', 'FAIL', `Dated ${fmt(extracted.documentDate)}: utility bills and statements must be less than 3 months old.`));
        else if (days < -1) fail(check('DOCUMENT_DATE', 'Recent document', 'FAIL', `Dated ${fmt(extracted.documentDate)}, which is in the future.`));
        else checks.push(check('DOCUMENT_DATE', 'Recent document', 'PASS', `Dated ${fmt(extracted.documentDate)} (${days} days ago).`));
      }
    } else {
      checks.push(check('DOCUMENT_DATE', 'Recent document', 'INFO', 'Ration cards and agreements have no 3-month limit.'));
    }
  }

  const passes = checks.filter((c) => c.status === 'PASS').length;
  const fails = checks.filter((c) => c.status === 'FAIL').length;
  const warns = checks.filter((c) => c.status === 'WARN').length;
  const score = Math.round((100 * passes) / Math.max(1, passes + fails + warns * 0.5));
  let status = mandatoryFail ? 'REJECTED' : 'VERIFIED';
  if (!mandatoryFail && source === 'ai-transcription') status = 'MANUAL_REVIEW'; // BR-31: AI-read text is confirmed by staff
  if (!mandatoryFail && documentType === 'ADDRESS_PROOF' && checks.some((c) => c.id === 'NAME_MATCH' && c.status === 'WARN')) status = 'MANUAL_REVIEW';
  const addressOk = checks.some((c) => c.id === 'ADDRESS' && c.status === 'PASS');
  return {
    status,
    score,
    maskedNumber: maskNumber(number),
    extracted: {
      name: extracted.name, dateOfBirth: extracted.dateOfBirth, address: extracted.address, city: extracted.city,
      pincode: extracted.pincode, documentDate: extracted.documentDate,
      issuer: hits[0] ? lower.match(hits[0])[0].replace(/\b\w/g, (c) => c.toUpperCase()) : null,
    },
    checks,
    proves: status === 'REJECTED' ? [] : meta.proves.filter((p) => p !== 'ADDRESS' || addressOk),
  };
}

// ------------------------------------------------------------------ overall KYC status
/**
 * BR-25/26: overall status from the verified documents (or an admin decision).
 * documents: [{ documentType, status, proves, extracted }]; review: { decision, note, at } | null.
 */
export function kycOverview({ documents = [], review = null, profileAddress = null }) {
  const verified = documents.filter((d) => d.status === 'VERIFIED');
  const by = (key) => verified.find((d) => (d.proves || []).includes(key));
  const requirements = REQUIREMENTS.map((r) => {
    const doc = by(r.key);
    return { ...r, satisfied: Boolean(doc), satisfiedBy: doc ? KYC_DOCUMENT_TYPES[doc.documentType].label : null };
  });
  let status;
  // BR-25: automatic checks never verify KYC - only a human admin decision does.
  if (review?.decision) status = review.decision;
  else if (!documents.length) status = 'NOT_STARTED';
  else if (requirements.every((r) => r.satisfied)) status = 'AWAITING_APPROVAL';
  else if (documents.some((d) => d.status === 'MANUAL_REVIEW')) status = 'MANUAL_REVIEW';
  else if (documents.every((d) => d.status === 'REJECTED')) status = 'REJECTED';
  else status = 'PENDING';

  const addrDoc = by('ADDRESS') || documents.find((d) => d.extracted?.address);
  const address = addrDoc?.extracted?.address || [profileAddress?.line1, profileAddress?.city, profileAddress?.state, profileAddress?.postalCode].filter(Boolean).join(', ') || null;
  const areaType = classifyArea({ address, city: addrDoc?.extracted?.city || profileAddress?.city });
  const missing = requirements.filter((r) => !r.satisfied).map((r) => r.key.toLowerCase());
  const summary = {
    VERIFIED: `KYC approved by the KYC team${review?.note ? `: ${review.note}` : '.'} You can file claims.`,
    AWAITING_APPROVAL: 'Your documents passed all automatic checks. The KYC team will review and approve them shortly; you can file claims once KYC is approved.',
    NOT_STARTED: 'Upload a photo ID and an address proof to complete KYC. Claims need verified KYC.',
    MANUAL_REVIEW: 'One or more documents need a manual check by the KYC team. You will be notified once reviewed.',
    REJECTED: review?.decision ? `KYC rejected by the KYC team: ${review.note || 'see the document checks'}.` : 'Your documents did not pass verification. Check the failed items and upload a correct document.',
    PENDING: `Almost there: still need a verified ${missing.join(' and ')} document.`,
  }[status];
  return {
    status, summary, requirements, areaType,
    city: addrDoc?.extracted?.city || profileAddress?.city || null,
    pincode: addrDoc?.extracted?.pincode || profileAddress?.postalCode || null,
  };
}

/** BR-25: an admin rejection marks every current document REJECTED (with the note); an approval restores the automatic results. */
export function applyReviewToDocuments(documents, decision, note) {
  for (const d of documents) {
    const checks = (d.checks || []).filter((c) => c.id !== 'ADMIN_REVIEW');
    if (decision === 'REJECTED') {
      if (!d.autoStatus) d.autoStatus = d.status;
      d.status = 'REJECTED';
      checks.push({ id: 'ADMIN_REVIEW', label: 'KYC team review', status: 'FAIL', detail: `Rejected by the KYC team: ${note}. Please remove this document and upload a new, clear copy.` });
    } else {
      if (d.autoStatus) d.status = d.autoStatus;
      d.autoStatus = undefined;
      checks.push({ id: 'ADMIN_REVIEW', label: 'KYC team review', status: 'PASS', detail: 'Approved by the KYC team.' });
    }
    d.checks = checks;
  }
}
