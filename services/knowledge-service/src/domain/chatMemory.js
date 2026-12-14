// BR-34 chat memory: short term (recent messages + running summary + focus) and long term (notes + summaries
// of earlier chats). Pure functions.

export const MEMORY_RULES = Object.freeze({
  recentMessages: 12,
  foldAfter: 20,
  summaryMaxChars: 1500,
  noteMaxChars: 500,
  maxNotes: 50,
  maxFacts: 60, // facts learned automatically (one per topic)
  pastChatSummaries: 3,
  relatedMessages: 4,
  maxRecallDistance: 0.75,
  minMessagesForSummary: 4,
  retentionDays: 90,
});

const SECRET = [
  { re: /\b(?:\d[ -]?){13,19}\b/, what: 'a card or account number' },
  { re: /\b[2-9]\d{3}[ -]?\d{4}[ -]?\d{4}\b/, what: 'an Aadhaar number' },
  { re: /\b[A-Z]{5}\d{4}[A-Z]\b/i, what: 'a PAN' },
  { re: /\b(password|passcode|otp|one[- ]time password|cvv|upi pin|atm pin)\b/i, what: 'a password or OTP' },
];

export function noteViolation(text, existingCount = 0) {
  const t = String(text || '').trim();
  if (t.length < 3) return 'A note needs at least 3 characters.';
  if (t.length > MEMORY_RULES.noteMaxChars) return `A note can be at most ${MEMORY_RULES.noteMaxChars} characters.`;
  const hit = SECRET.find((s) => s.re.test(t.replace(/\b(CLM|POL)-[A-Z0-9-]+\b/gi, ' ')));
  if (hit) return `I can't remember ${hit.what} - please never share it here.`;
  if (existingCount >= MEMORY_RULES.maxNotes) return `You already have ${MEMORY_RULES.maxNotes} saved notes. Delete some in "What I remember" first.`;
  return null;
}

export function rememberIntent(message) {
  const m = String(message || '').trim().match(/^(?:please\s+)?(?:remember|note down|make a note|save (?:a |this )?note|note)(?:\s+that)?\s*[:,-]?\s+([\s\S]{3,})$/i);
  return m ? `${m[1].trim().replace(/[.\s]+$/, '')}.` : null;
}

export const recallIntent = (message) => /\b(what do you (remember|know about me)|what have you remembered|my (saved )?notes|show (my )?notes|what did we (talk|discuss))\b/i.test(String(message || ''));

export function titleFrom(message) {
  const t = String(message || '').replace(/\s+/g, ' ').trim();
  return t.length > 60 ? `${t.slice(0, 57)}…` : t || 'New chat';
}

/** Short-term memory the model sees: running summary + the last N messages. */
export function memoryWindow(chat, n = MEMORY_RULES.recentMessages) {
  const messages = chat?.messages || [];
  return { summary: chat?.summary || '', recent: messages.slice(-n).map((m) => ({ role: m.role, content: m.content })) };
}

/** Messages to fold into the running summary now, or []. */
export function messagesToFold(chat) {
  const messages = chat?.messages || [];
  const done = chat?.summarizedCount || 0;
  if (messages.length - done <= MEMORY_RULES.foldAfter) return [];
  return messages.slice(done, messages.length - MEMORY_RULES.recentMessages);
}

export function clampSummary(text) {
  const t = String(text || '').trim();
  return t.length <= MEMORY_RULES.summaryMaxChars ? t : `…${t.slice(-(MEMORY_RULES.summaryMaxChars - 1))}`;
}

/** Rule-based summary: what the customer asked and which records were discussed. */
export function localSummary(previous, messages, focus = {}) {
  const asked = messages.filter((m) => m.role === 'user').map((m) => m.content.replace(/\s+/g, ' ').slice(0, 90));
  const refs = new Set();
  for (const m of messages) for (const s of m.sources || []) if (s.kind === 'CLAIM' || s.kind === 'POLICY') refs.add(s.label);
  const parts = [previous?.trim()].filter(Boolean);
  if (asked.length) parts.push(`Customer asked: ${asked.join(' | ')}.`);
  if (refs.size) parts.push(`Records discussed: ${[...refs].slice(0, 12).join(', ')}.`);
  if (focus?.claimNumber || focus?.policyNumber) parts.push(`Last in focus: ${[focus.policyNumber, focus.claimNumber].filter(Boolean).join(', ')}.`);
  return clampSummary(parts.join('\n'));
}

/** Long-term summary of a whole chat (BR-34), dated so later chats know when it happened. */
export function chatGist(chat, when = new Date()) {
  const body = chat.summary || localSummary('', chat.messages || [], chat.focus);
  const d = new Date(when);
  return clampSummary(`Chat on ${d.toISOString().slice(0, 10)} "${chat.title}": ${body}`);
}

export function nextFocus(focus = {}, used = {}) {
  const f = { policyNumber: focus.policyNumber || null, claimNumber: focus.claimNumber || null, claimId: focus.claimId || null };
  if (focus.customerId || used.customerId) Object.assign(f, { customerId: focus.customerId || null, customerName: focus.customerName || null });
  if (used.customerId && used.customerId !== focus.customerId) {
    // admin chats: a different customer clears the previous customer's claim and policy
    Object.assign(f, { customerId: used.customerId, customerName: used.customerName || null, claimNumber: null, claimId: null, policyNumber: null });
  }
  if (used.claimNumber) Object.assign(f, { claimNumber: used.claimNumber, claimId: used.claimId || null });
  if (used.policyNumber) f.policyNumber = used.policyNumber;
  return f;
}

export function expiryFrom(date = new Date()) {
  return new Date(new Date(date).getTime() + MEMORY_RULES.retentionDays * 86_400_000);
}
