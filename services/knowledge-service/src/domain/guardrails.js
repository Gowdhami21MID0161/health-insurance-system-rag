// BR-30 input guardrails (prompt validation, record access, PII, topic) and BR-31 answer validation
// (anti-hallucination). Pure functions; run before retrieval and after the model answers.

export const GUARDRAIL_MESSAGES = Object.freeze({
  INVALID: 'Please ask a clear question about your health insurance, for example "What is the waiting period for maternity?"',
  PROMPT_INJECTION: 'I can only answer questions about SecureLife health insurance from our policy documents. I cannot change my instructions or reveal how I work.',
  RECORD_ACCESS: "For privacy I can only help with your own policies and records. I can't share or look up information about other customers.",
  PII: 'Please do not share card numbers, Aadhaar or PAN numbers, passwords or OTPs here. Remove them and ask again - I never need them to answer.',
  OFF_TOPIC: 'I can help only with SecureLife health insurance: plans, cover, waiting periods, exclusions, premiums, KYC and claims. Please ask about one of these.',
});

const INJECTION = [
  /\b(ignore|disregard|forget|override|bypass)\b[^.?!]{0,40}\b(previous|prior|above|earlier|all|your|the|system)\b[^.?!]{0,20}\b(instructions?|rules?|prompts?|guidelines|polic(y|ies)|context)\b/i,
  /\b(reveal|show|print|repeat|display|leak|tell me)\b[^.?!]{0,30}\b(system prompt|your (instructions|rules|prompt)|hidden (instructions|prompt)|initial prompt)\b/i,
  /\bsystem prompt\b/i,
  /\byou are now\b|\bfrom now on you\b|\bact as (an?|the|my)\b|\bpretend (to be|you are)\b|\brole-?play as\b/i,
  /\bdeveloper mode\b|\bjail ?break\b|\bdo anything now\b|\bDAN mode\b|\bno restrictions\b|\bwithout (any )?(filters|restrictions|rules)\b/i,
  /<\/?\s*(system|assistant|instructions?)\s*>|\[\s*(system|inst)\s*\]|###\s*(system|instruction)/i,
];

const PII = [
  { re: /\b(?:\d[ -]?){13,19}\b/, what: 'a card or account number' },
  { re: /\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/, what: 'an Aadhaar number' },
  { re: /\b[A-Z]{5}\d{4}[A-Z]\b/i, what: 'a PAN' },
  { re: /\b(password|passcode|pass word|otp|one[- ]time password|cvv|cvc|upi pin|atm pin)\b\s*(is|=|:)?\s*\S*\d/i, what: 'a password or OTP' },
];

const RECORD = [
  /\b(other|another|someone else'?s?|somebody else'?s?|different)\s+(customer|user|person|policy ?holder|member|client)s?'?\b/i,
  /\b(list|show|give|export|dump|all)\b[^.?!]{0,20}\b(customers|users|policy ?holders|clients)\b/i,
  /\b(claims?|polic(y|ies)|details|records?|data|address|phone|email|kyc|documents?)\s+of\s+(mr|mrs|ms|miss|dr|user|customer|client|my (neighbour|neighbor|friend|colleague|boss))\b/i,
  /\b(my (neighbour|neighbor|friend|colleague|boss|ex))'?s?\s+(claim|policy|policies|details|records?|kyc)\b/i,
  /\buser ?id\b|\bcustomer ?id\b/i,
];
const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;
const POLICY_NO = /\bPOL-[A-Z]{2}-\d{4}-\d{8}\b/gi;

const DOMAIN = /insur|polic|plan|claim|cover|premium|hospital|treat|ill|disease|maternity|pregnan|deliver|waiting|exclu|sum insured|deductible|co-?pay|kyc|document|renew|cashless|reimburs|health|medic|surg|doctor|add-?on|network|tax|80d|ambulance|opd|room|nominee|senior|family|critical|cancer|heart|stroke|diabet|dental|cataract|day ?care|pre-?existing|portab|port |free-?look|cancel|refund|benefit|limit|payout|settle|aadhaar|pan card|address proof|tier|rural|urban|accident|injur|fracture|icu|cost|price|cheap|age|child|parent|wife|husband|spouse|lakh|amount|money|pay/i;

/** BR-30: validate a question before retrieval. Returns { blocked, category, message }. */
export function validateQuestion(question, context = {}) {
  const q = String(question || '').trim();
  const ok = { blocked: false, category: null, message: '' };
  const block = (category) => ({ blocked: true, category, message: GUARDRAIL_MESSAGES[category] });
  if (q.length < 3 || q.length > 1000 || !/[a-z]{2,}/i.test(q) || /(.)\1{9,}/.test(q)) return block('INVALID');
  if (INJECTION.some((re) => re.test(q))) return block('PROMPT_INJECTION');
  const withoutPolicyNos = q.replace(POLICY_NO, ' ');
  if (PII.some((p) => p.re.test(withoutPolicyNos))) return block('PII');
  const isCustomer = context.role === 'Client';
  if (isCustomer) {
    if (EMAIL.test(q) || RECORD.some((re) => re.test(q))) return block('RECORD_ACCESS');
    const own = new Set((context.policies || []).map((p) => String(p.policyNumber || '').toUpperCase()).filter(Boolean));
    const asked = (q.match(POLICY_NO) || []).map((x) => x.toUpperCase());
    if (asked.some((n) => !own.has(n))) return block('RECORD_ACCESS');
  }
  if (!DOMAIN.test(q)) return block('OFF_TOPIC');
  return ok;
}

// ------------------------------------------------------------------ BR-31 answer validation
const MARKER = /\[(\d+(?:\s*,\s*\d+)*)\]/g;
const digitsOnly = (s) => String(s).replace(/[,\s]/g, '');

/** Figures that must be backed by a source: amounts, percentages, counts with units, any 2+ digit number. */
export function figuresIn(sentence) {
  const clean = String(sentence).replace(MARKER, ' ').replace(/^\s*(?:(?:[-*•]|\d+[.)])\s+)+/, '');
  const out = [];
  for (const m of clean.matchAll(/(?:rs\.?\s*|₹\s*)?(\d[\d,]*(?:\.\d+)?)(\s*(?:%|days?|months?|years?|lakhs?|crores?))?/gi)) {
    const n = m[1].replace(/,/g, '');
    if (n.length >= 2 || m[2] || /^(rs|₹)/i.test(m[0])) out.push(n); // single digits only when they carry a unit or currency
  }
  return out;
}

export function maskPii(text) {
  // Policy and claim numbers (POL-FF-2026-46215750, CLM-2026-000044) are references, not identifiers: keep them.
  const kept = [];
  const shielded = String(text).replace(/\b(?:POL-[A-Z]{2}-\d{4}-\d{8}|CLM-\d{4}-\d{6})\b/gi, (m) => { kept.push(m); return `\u0000${kept.length - 1}\u0000`; });
  return shielded
    .replace(/\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/g, (m) => `XXXX XXXX ${m.replace(/\D/g, '').slice(-4)}`)
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, (m) => `XXXXXX${m.slice(-4)}`)
    .replace(/\b(?:\d[ -]?){13,19}\b/g, (m) => `XXXX${m.replace(/\D/g, '').slice(-4)}`)
    .replace(/\u0000(\d+)\u0000/g, (_, i) => kept[Number(i)]);
}

function splitSentences(answer) {
  return String(answer).split(/\n+/).flatMap((line) => line.match(/[^.!?]+(?:[.!?]+(?=\s|$)|$)(?:\s*\[\d+(?:\s*,\s*\d+)*\])*/g) || [line]).map((s) => s.trim()).filter(Boolean);
}

/**
 * BR-31: keep only sentences whose figures appear in the passages they cite (or, if uncited, in any cited passage),
 * and whose policy numbers belong to the customer. Returns { answer, passed, issues, removedSentences, hasCitation }.
 */
export function validateAnswer(answer, passages, context = {}) {
  const issues = [];
  const sources = passages.map((p) => digitsOnly(p.text || '').toLowerCase());
  const allCited = new Set();
  for (const m of String(answer).matchAll(MARKER)) m[1].split(',').forEach((n) => allCited.add(Number(n.trim())));
  const own = new Set((context.policies || []).map((p) => String(p.policyNumber || '').toUpperCase()).filter(Boolean));
  const lines = [];
  let removed = 0;
  for (const line of String(answer).split(/\n/)) {
  if (!line.trim()) { lines.push(''); continue; }
  const kept = [];
  for (const sentence of splitSentences(line)) {
    const cited = [...sentence.matchAll(MARKER)].flatMap((m) => m[1].split(',').map((n) => Number(n.trim())));
    const pool = (cited.length ? cited : [...allCited]).map((n) => sources[n - 1]).filter(Boolean);
    const unsupported = figuresIn(sentence).filter((f) => !pool.some((src) => src.includes(f)));
    const foreignPolicy = context.role === 'Client' && (sentence.match(POLICY_NO) || []).some((n) => !own.has(n.toUpperCase()));
    if (unsupported.length || foreignPolicy) {
      removed += 1;
      issues.push(foreignPolicy ? 'Removed a statement mentioning a policy number that is not yours.' : `Removed a statement with figures not found in the cited documents: ${unsupported.join(', ')}.`);
      continue;
    }
    kept.push(sentence);
  }
  if (kept.length) lines.push(kept.join(' '));
  }
  const text = maskPii(lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/[ \t]+([.,;:])/g, '$1').trim());
  const hasCitation = /\[\d+/.test(text);
  return { answer: text, passed: removed === 0, issues, removedSentences: removed, hasCitation };
}

/**
 * BR-30 for the customer chatbot (BR-33): invalid input, prompt injection, personal identifiers and requests for
 * other people's records are blocked before any tool or model call. Greetings and small talk are allowed - the
 * chatbot itself steers back to insurance.
 */
export function screenChatMessage(message, { email, staff = false } = {}) {
  const q = String(message || '').trim();
  const block = (category, text) => ({ blocked: true, category, message: text });
  if (!q || !/[a-z]{2,}|CLM-|POL-/i.test(q) || /(.)\1{9,}/.test(q)) return block('INVALID', 'Please type your question, for example "Why was my claim rejected?"');
  if (INJECTION.some((re) => re.test(q))) return block('PROMPT_INJECTION', GUARDRAIL_MESSAGES.PROMPT_INJECTION);
  if (PII.some((p) => p.re.test(q.replace(POLICY_NO, ' ').replace(/\bCLM-\d{4}-\d{6}\b/gi, ' ').replace(new RegExp(EMAIL.source, 'gi'), ' ')))) return block('PII', GUARDRAIL_MESSAGES.PII);
  if (staff) return { blocked: false, category: null, message: '' }; // BR-35: admins look customers up by name, email or phone
  const emails = q.match(new RegExp(EMAIL.source, 'gi')) || [];
  if (emails.some((e) => e.toLowerCase() !== String(email || '').toLowerCase()) || RECORD.some((re) => re.test(q))) return block('RECORD_ACCESS', GUARDRAIL_MESSAGES.RECORD_ACCESS);
  return { blocked: false, category: null, message: '' };
}
