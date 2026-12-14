// BR-33 rule-based planner for the customer chatbot: picks the tools when no language model is available
// (or it fails), from claim / policy numbers, keywords and the chat focus (BR-34). Pure functions.

const CLAIM_FULL = /\bCLM-?(\d{4})-?(\d{1,6})\b/gi;
const CLAIM_SHORT = /\b(?:CLM|claim)\s*(?:no\.?|number|#)?\s*-?\s*(\d{1,6})\b(?!-)/gi;
const POLICY = /\bPOL-[A-Z]{2}-\d{4}-\d{8}\b/gi;

export function claimNumbersIn(text, year = new Date().getUTCFullYear()) {
  const t = String(text || '');
  const out = [];
  for (const m of t.matchAll(CLAIM_FULL)) out.push(`CLM-${m[1]}-${m[2].padStart(6, '0')}`);
  for (const m of t.replace(CLAIM_FULL, ' ').matchAll(CLAIM_SHORT)) out.push(`CLM-${year}-${m[1].padStart(6, '0')}`);
  return [...new Set(out)];
}
export const policyNumbersIn = (text) => [...new Set((String(text || '').match(POLICY) || []).map((p) => p.toUpperCase()))];

const GREETING = /^\s*(hi|hii+|hello|hey|good (morning|afternoon|evening)|namaste|vanakkam|thanks?|thank you|ok|okay)\b[\s!.?]*$/i;
const KYC = /\b(kyc|verif(y|ied|ication)|identity|id proof|address proof|aadhaar card|pan card)\b/i;
const POLICIES = /\b(my (policy|policies|plan|plans|cover|coverage)|policies do i|plans do i|which (policy|plan)|am i covered|when does my cover|cover (start|end)|sum insured left|renew)\b/i;
const CLAIMS = /\b(my claims?|claims? status|status of my claim|latest claim|last claim|all (my )?claims)\b/i;
const ISSUE = /\b(rejected|reject|not eligible|ineligible|problem|issue|error|flag(ged)?|red flag|wrong|stuck|pending|why|fix|what (should|do) i do|how (do|can) i (fix|solve|resubmit|reopen)|resubmit|reopen|go back|outside|coverage period|not payable|missing)\b/i;
const FOLLOW = /\b(it|its|this|that|this claim|the claim|documents?|dates?|fix|why|next|what now|status)\b/i;
const DOC_QUESTION = /\b(waiting period|what is covered|covered for|exclu|co-?pay|deductible|room rent|maternity|pre-?existing|cashless|reimburse|survival period|add-?on|premium|free-?look|portab|documents? (do i need|needed|required)|which documents|how (to|do i) (claim|buy|cancel|port)|tax|80d|network hospital)\b/i;

/** Tools to run for a message: [{ name, input }]. */
export function planTools(message, focus = {}, { fallbackSearch = true } = {}) {
  const t = String(message || '');
  if (GREETING.test(t)) return [];
  const plan = [];
  const year = Number(String(focus.claimNumber || '').match(/^CLM-(\d{4})/)?.[1]) || undefined;
  for (const c of claimNumbersIn(t, year).slice(0, 3)) plan.push({ name: 'get_claim', input: { claimNumber: c } });
  for (const p of policyNumbersIn(t).slice(0, 2)) plan.push({ name: 'get_policy', input: { policyNumber: p } });
  if (plan.length) return plan;
  if (/\b(my age|how old am i|my (date of birth|dob|birthday)|my (name|email|phone|profile|account))\b/i.test(t)) return [{ name: 'my_account', input: {} }];
  if (KYC.test(t) && !DOC_QUESTION.test(t)) return [{ name: 'my_account', input: {} }];
  if (ISSUE.test(t) && /\bclaim\b/i.test(t) && !/\bclaims\b/i.test(t)) return focus.claimNumber ? [{ name: 'get_claim', input: { claimNumber: focus.claimNumber } }] : [{ name: 'my_claims', input: { issuesOnly: true } }];
  if (CLAIMS.test(t)) return [{ name: 'my_claims', input: {} }];
  if (POLICIES.test(t)) return [{ name: 'my_policies', input: {} }];
  if (DOC_QUESTION.test(t) && !(focus.claimNumber && /\b(it|this|my claim)\b/i.test(t))) return [{ name: 'search_policy_docs', input: { question: t } }];
  if (focus.claimNumber && (FOLLOW.test(t) || ISSUE.test(t))) return [{ name: 'get_claim', input: { claimNumber: focus.claimNumber } }];
  if (ISSUE.test(t) || /\bclaim\b/i.test(t)) return [{ name: 'my_claims', input: { issuesOnly: true } }];
  if (/\b(policy|plan|cover)\b/i.test(t) && focus.policyNumber) return [{ name: 'get_policy', input: { policyNumber: focus.policyNumber } }];
  if (fallbackSearch && t.split(/\s+/).length >= 3) return [{ name: 'search_policy_docs', input: { question: t } }];
  return [];
}

export const HELP = [
  'I can help with your policies, claims and KYC, and answer questions about our plans. For example:',
  '- "Why was my claim rejected?" or "What is the status of claim 44?"',
  '- "How do I fix the date error on my claim?"',
  '- "Which policies do I have and when does my cover start?"',
  '- "Is my KYC verified?"',
  '- "What is the waiting period for maternity?"',
  '- "Remember that I prefer short answers" (I will remember it in all our chats)',
].join('\n');
