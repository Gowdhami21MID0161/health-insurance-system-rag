// BR-35 admin chatbot: masked record views, the rule-based planner and plain-text answers. Pure functions.
import { maskPii } from './guardrails.js';
import { claimNumbersIn, policyNumbersIn } from './chatPlanner.js';
import { dmy, inr, describePolicy, describeClaimLine } from './chatRecords.js';

const words = (s) => String(s || '').replace(/_/g, ' ').toLowerCase();
export const maskPhone = (p) => { const d = String(p || '').replace(/\D/g, ''); return d.length >= 4 ? `XXXXXX${d.slice(-4)}` : null; };

export function customerCard(u) {
  if (!u) return null;
  return { customerId: String(u.id || u._id), name: u.name, email: u.email, phone: maskPhone(u.phone), status: u.status, kycStatus: u.kycStatus || 'NOT_STARTED', joined: dmy(u.createdAt) };
}

/** What the admin should look at for a claim, and where. */
export function adminClaimAdvice(c) {
  const fails = c.issues.filter((i) => i.status === 'FAIL');
  const warns = c.issues.filter((i) => i.status === 'WARN');
  const steps = [];
  if (c.status === 'SUBMITTED' || c.status === 'UNDER_REVIEW') {
    if (c.aiDecision === 'ELIGIBLE') steps.push(`The AI check found it eligible${c.payable ? ` with an estimated payable of ${inr(c.payable)}` : ''}. Review the documents and approve or reject on the Claims page.`);
    else if (c.aiDecision) steps.push(`The AI check says ${words(c.aiDecision)} - it is advice only; you make the decision on the Claims page.`);
    if (fails.length) steps.push(`Failed checks: ${fails.map((i) => `${i.check} (${i.detail})`).join('; ')}`);
    if (warns.length) steps.push(`Warnings to check: ${warns.map((i) => `${i.check} (${i.detail})`).join('; ')}`);
  } else if (c.status === 'DOCUMENTS_PENDING') {
    steps.push(`Waiting for the customer${c.missingDocuments.length ? ` to upload: ${c.missingDocuments.join(', ')}` : ' to submit it for AI assessment'}. Nothing to review yet.`);
  } else if (c.status === 'REJECTED') {
    steps.push(`Rejected${c.rejectionReason ? `: ${c.rejectionReason}` : ''}. The customer can fix and resubmit (${c.reopenCount} of 3 reopens used).`);
  } else if (c.status === 'APPROVED') steps.push(`Approved for ${inr(c.approvedAmount)}.`);
  return { steps, actions: [{ label: `Review ${c.claimNumber}`, to: `/admin/claims?claim=${c.claimId}` }] };
}

export function describeAdminClaim(c, owner) {
  const lines = [`${c.claimNumber}: ${words(c.type)} claim of ${inr(c.amount)}, incident ${c.incidentDate}, policy ${c.policyNumber || '-'}${owner ? `, customer ${owner.name} (${owner.email})` : ''}.`];
  lines.push(`Status: ${words(c.status)}.${c.aiDecision ? ` AI check: ${words(c.aiDecision)}.` : ''}`);
  if (c.documents.length) lines.push(`Documents: ${c.documents.map((d) => `${d.file}${d.dateIssue ? ' (date outside cover)' : ''}`).join(', ')}.`);
  const advice = adminClaimAdvice(c);
  if (advice.steps.length) lines.push(advice.steps.map((s) => `- ${s}`).join('\n'));
  if (c.lastEvents.length) lines.push(`Latest: ${c.lastEvents.map((e) => `${e.at} ${words(e.status)}${e.note ? ` - ${e.note.slice(0, 120)}` : ''}`).join(' | ')}`);
  return maskPii(lines.join('\n'));
}

export function describeCustomer(cust, policies = [], claims = []) {
  const lines = [`${cust.name} - ${cust.email}, phone ${cust.phone || '-'}, account ${words(cust.status)}, KYC ${words(cust.kycStatus)}, joined ${cust.joined}.`];
  lines.push(policies.length ? `Policies:\n${policies.map((p) => `- ${describePolicy(p)}`).join('\n')}` : 'No policies.');
  lines.push(claims.length ? `Claims:\n${claims.slice(0, 10).map((c) => `- ${describeClaimLine(c)}`).join('\n')}` : 'No claims.');
  return maskPii(lines.join('\n'));
}

export function describeQueue(q) {
  const order = ['SUBMITTED', 'UNDER_REVIEW', 'DOCUMENTS_PENDING', 'APPROVED', 'REJECTED'];
  const counts = order.map((s) => `${words(s)}: ${q.counts?.[s] || 0}`).join(', ');
  const waiting = q.waiting || [];
  return [`Claims by status - ${counts}.`, waiting.length ? `Waiting for the claims team (oldest first):\n${waiting.map((c) => `- ${describeClaimLine(c)}`).join('\n')}` : 'No claims are waiting for review.'].join('\n');
}

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/;
const FIND = /\b(?:find|search|look ?up|show|who is|details of|customer|about)\s+(?:the\s+)?(?:customer\s+)?(?:named\s+|called\s+)?([A-Za-z][A-Za-z .'-]{1,60}?)\s*(?:\?|$|'s\b|\b(?:policies|policy|claims?|kyc|account|details)\b)/i;
const STOP = /^(my|the|all|any|this|that|it|her|his|them|claims?|policies|policy|kyc|pending|waiting|queue|status|me|a|an)$/i;
const QUEUE = /\b(queue|pending (claims|review)|waiting (for|claims)|to review|need(s)? review|how many claims|claims? (today|count|summary|overview)|dashboard|backlog)\b/i;
const DOC_QUESTION = /\b(waiting period|what is covered|exclu|co-?pay|deductible|room rent|maternity|pre-?existing|cashless|reimburse|survival period|add-?on|premium|free-?look|portab|documents? (do|are) (needed|required)|which documents|tax|80d|network hospital|rule|BR-\d+|sum insured)\b/i;
const PRONOUN = /\b(her|his|their|she|he|them|this customer|the customer)\b/i;
const IT = /\b(it|this claim|the claim|documents?|why|fix|next|status)\b/i;

export function customerQueryIn(text) {
  const t = String(text || '');
  const e = t.match(EMAIL);
  if (e) return e[0];
  const phone = t.match(/\+?\d[\d -]{8,}\d/);
  if (phone && !/CLM-|POL-/i.test(t)) return phone[0].replace(/\D/g, '');
  const m = t.match(FIND);
  const name = m?.[1]?.trim().replace(/\s+/g, ' ');
  return name && !STOP.test(name) && !name.split(' ').every((w) => STOP.test(w)) ? name : null;
}

/** BR-35 tools for an admin message: [{ name, input }]. */
export function planAdminTools(message, focus = {}, { fallbackSearch = true } = {}) {
  const t = String(message || '');
  if (/^\s*(hi|hello|hey|thanks?|thank you|ok|okay|good (morning|afternoon|evening))\b[\s!.?]*$/i.test(t)) return [];
  const plan = [];
  const year = Number(String(focus.claimNumber || '').match(/^CLM-(\d{4})/)?.[1]) || undefined;
  for (const c of claimNumbersIn(t, year).slice(0, 3)) plan.push({ name: 'get_claim', input: { claimNumber: c } });
  for (const p of policyNumbersIn(t).slice(0, 2)) plan.push({ name: 'get_policy', input: { policyNumber: p } });
  if (plan.length) return plan;
  if (QUEUE.test(t)) return [{ name: 'claims_queue', input: {} }];
  const q = customerQueryIn(t);
  if (q) return [{ name: 'find_customer', input: { query: q } }];
  if (focus.customerId && PRONOUN.test(t)) return [{ name: 'customer_overview', input: { customerId: focus.customerId } }];
  if (DOC_QUESTION.test(t)) return [{ name: 'search_policy_docs', input: { question: t } }];
  if (focus.claimNumber && IT.test(t)) return [{ name: 'get_claim', input: { claimNumber: focus.claimNumber } }];
  if (focus.customerId && /\b(policies|claims|kyc|account)\b/i.test(t)) return [{ name: 'customer_overview', input: { customerId: focus.customerId } }];
  if (fallbackSearch && t.split(/\s+/).length >= 3) return [{ name: 'search_policy_docs', input: { question: t } }];
  return [];
}

export const ADMIN_HELP = [
  'I can look things up and explain them for you. For example:',
  '- "Which claims are waiting for review?"',
  '- "Explain claim 81" or "Why is CLM-2026-000081 not eligible?"',
  '- "Find customer Ravi Kumar" (or an email / phone), then "show her claims"',
  '- "Is POL-IN-2026-12345678 active?"',
  '- "What is the waiting period for maternity?"',
  '- "Remember that I review cashless claims first"',
  'I only read and explain - approve or reject on the Claims page.',
].join('\n');
