// BR-33 customer chatbot tools: read-only lookups of the signed-in customer's OWN records (user, policy and claims
// services) plus policy-document search. Each tool returns { ok, data, sources, actions, used }: `data` goes to the
// model (or the rule planner), `sources` and `actions` (links to fix the issue) are shown under the answer, and
// `used` updates the chat focus (BR-34).
import { config, serviceClient, audit } from '@ims/common';
import { accountCard, policyCard, claimCard, claimAdvice, kycAdvice, policyAdvice } from '../domain/chatRecords.js';
import { retrievePassages } from '../retrieval/retriever.js';
import { getProviders } from '../providers/index.js';
import { ragConfig } from '../config.js';

const CLAIM_NO = /^CLM-\d{4}-\d{6}$/;
const POLICY_NO = /^POL-[A-Z0-9-]{4,40}$/;

/** OpenAI function schemas for the language model (LangChain bindTools). */
export const TOOL_SCHEMAS = [
  { name: 'my_account', description: "The customer's account and KYC status, with the steps to finish KYC if it is not verified.", parameters: { type: 'object', additionalProperties: false, properties: {} } },
  { name: 'my_policies', description: "All of the customer's policies: plan, status, policy number, cover dates, sum insured, add-ons.", parameters: { type: 'object', additionalProperties: false, properties: {} } },
  { name: 'my_claims', description: "All of the customer's claims (newest first) with status and AI check result; claims that need the customer's action are listed with next steps.", parameters: { type: 'object', additionalProperties: false, properties: {} } },
  { name: 'get_claim', description: "One of the customer's claims by number (CLM-YYYY-NNNNNN): status, AI check, failed checks, document date problems, missing documents, rejection reason, timeline and the exact next steps to fix it.", parameters: { type: 'object', additionalProperties: false, required: ['claimNumber'], properties: { claimNumber: { type: 'string' } } } },
  { name: 'get_policy', description: "One of the customer's policies by number (POL-...) and the claims made on it.", parameters: { type: 'object', additionalProperties: false, required: ['policyNumber'], properties: { policyNumber: { type: 'string' } } } },
  { name: 'search_policy_docs', description: 'Search the SecureLife policy documents (plan wordings, claims guide, KYC and claim rules, FAQ) for rules such as waiting periods, exclusions, co-pay, required documents. Returns numbered passages to cite as [n].', parameters: { type: 'object', additionalProperties: false, required: ['question'], properties: { question: { type: 'string' } } } },
  { name: 'save_note', description: 'Save a long-term note about the customer (only when they explicitly ask you to remember something). Never passwords, OTPs, card, Aadhaar or PAN numbers.', parameters: { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string' } } } },
].map((f) => ({ type: 'function', function: f }));

/** Service access for one customer; tests pass their own. */
export function defaultDeps(user) {
  const users = serviceClient(config.services.user, { timeoutMs: 5000 });
  const policy = serviceClient(config.services.policy, { timeoutMs: 5000 });
  const claims = serviceClient(config.services.claims, { timeoutMs: 5000 });
  return {
    userId: user.id,
    getUser: () => users.get(`/internal/users/${user.id}`),
    purchases: () => policy.get(`/internal/users/${user.id}/purchases`),
    purchaseByNumber: (n) => policy.get(`/internal/purchases/by-number/${encodeURIComponent(n)}`),
    claims: () => claims.get(`/internal/users/${user.id}/claims`),
    claimByNumber: (n) => claims.get(`/internal/claims/by-number/${encodeURIComponent(n)}`),
    searchDocs: async (question, policies = []) => (await retrievePassages({ question, context: { role: 'Client', policies }, providers: getProviders(), topK: ragConfig.retrieveTopK, topN: 4 })).passages,
  };
}

const fail = (message) => ({ ok: false, data: { error: message }, sources: [], actions: [], used: {} });
const brief = (c) => ({ claimNumber: c.claimNumber, status: c.status, type: c.type, amount: c.amount, incidentDate: c.incidentDate, policyNumber: c.policyNumber, aiDecision: c.aiDecision });
const NOT_YOURS = 'not found among your claims';

export async function runTool(name, input = {}, { deps, saveNote } = {}) {
  const refs = {};
  const me = String(deps.userId);
  try {
    switch (name) {
      case 'my_account': {
        const account = accountCard(await deps.getUser());
        const advice = kycAdvice(account);
        return { ok: true, data: { account, nextSteps: advice.steps }, sources: [{ kind: 'ACCOUNT', label: 'Your account', ref: 'account' }], actions: advice.actions, used: {} };
      }
      case 'my_policies': {
        const policies = (await deps.purchases()).map(policyCard);
        const actions = policies.flatMap((p) => policyAdvice(p).actions).filter((a, i, all) => all.findIndex((b) => b.to === a.to) === i);
        return {
          ok: true, data: { policies: policies.map(({ ownerId, purchaseId, ...p }) => ({ ...p, nextSteps: policyAdvice(p).steps })) },
          sources: policies.filter((p) => p.policyNumber).map((p) => ({ kind: 'POLICY', label: p.policyNumber, ref: p.policyNumber })), actions, used: {},
        };
      }
      case 'my_claims': {
        const claims = (await deps.claims()).map(claimCard);
        const needing = claims.filter((c) => ['REJECTED', 'DOCUMENTS_PENDING'].includes(c.status) || (c.status === 'SUBMITTED' && c.aiDecision && c.aiDecision !== 'ELIGIBLE'));
        return {
          ok: true,
          data: { claims: claims.map(brief), needYourAction: needing.map((c) => ({ claimNumber: c.claimNumber, status: c.status, nextSteps: claimAdvice(c).steps })) },
          sources: claims.slice(0, 8).map((c) => ({ kind: 'CLAIM', label: c.claimNumber, ref: c.claimNumber })),
          actions: needing.slice(0, 3).flatMap((c) => claimAdvice(c).actions),
          used: claims.length === 1 ? { claimNumber: claims[0].claimNumber, claimId: claims[0].claimId, policyNumber: claims[0].policyNumber } : {},
          claims, needing,
        };
      }
      case 'get_claim': {
        const n = String(input.claimNumber || '').toUpperCase();
        if (!CLAIM_NO.test(n)) return fail('Claim numbers look like CLM-2026-000044.');
        refs.claimNumber = n;
        const raw = await deps.claimByNumber(n).catch((e) => (e?.status === 404 ? null : Promise.reject(e)));
        if (!raw || String(raw.userId) !== me) return fail(`Claim ${n} was ${NOT_YOURS}. Check the number on your Claims page.`); // BR-33: never another customer's claim
        const claim = claimCard(raw);
        const advice = claimAdvice(claim);
        const { ownerId, ...visible } = claim;
        return {
          ok: true, data: { claim: visible, nextSteps: advice.steps },
          sources: [{ kind: 'CLAIM', label: n, ref: n }], actions: advice.actions,
          used: { claimNumber: n, claimId: claim.claimId, policyNumber: claim.policyNumber }, claim,
        };
      }
      case 'get_policy': {
        const n = String(input.policyNumber || '').toUpperCase();
        if (!POLICY_NO.test(n)) return fail('Policy numbers look like POL-IN-2026-46476311.');
        refs.policyNumber = n;
        const raw = await deps.purchaseByNumber(n).catch((e) => (e?.status === 404 ? null : Promise.reject(e)));
        if (!raw || String(raw.userId) !== me) return fail(`Policy ${n} was not found among your policies. Check the number on My Policies.`);
        const policy = policyCard(raw);
        const onPolicy = (await deps.claims()).filter((c) => String(c.purchaseId) === policy.purchaseId).map(claimCard).map(brief);
        const advice = policyAdvice(policy);
        const { ownerId, purchaseId, ...visible } = policy;
        return { ok: true, data: { policy: visible, claims: onPolicy, nextSteps: advice.steps }, sources: [{ kind: 'POLICY', label: n, ref: n }], actions: advice.actions, used: { policyNumber: n }, policy, onPolicy };
      }
      case 'search_policy_docs': {
        const q = String(input.question || '').trim();
        if (q.length < 3) return fail('Ask a question about the policy rules.');
        const owned = (await deps.purchases().catch(() => [])).map((p) => ({ planType: p.category, policyNumber: p.policyNumber, status: p.status }));
        const passages = await deps.searchDocs(q, owned);
        return {
          ok: true,
          data: { passages: passages.map((p, i) => ({ n: i + 1, document: p.fileName, page: p.pageNumber, text: String(p.text || '').slice(0, 1200) })) },
          sources: passages.map((p, i) => ({ kind: 'DOCUMENT', label: `[${i + 1}] ${p.fileName}${p.pageNumber ? ` p.${p.pageNumber}` : ''}`, ref: p.documentId || p.fileName })),
          actions: [], used: {}, passages,
        };
      }
      case 'save_note': {
        if (!saveNote) return fail('Notes are not available here.');
        const saved = await saveNote(String(input.text || ''));
        return { ok: true, data: { saved: saved.text }, sources: [{ kind: 'MEMORY', label: 'Saved note', ref: String(saved.id) }], actions: [], used: {}, saved };
      }
      default:
        return fail(`Unknown tool ${name}.`);
    }
  } catch (err) {
    if (err?.status === 422) return fail(err.message);
    return fail('I could not load your records right now. Please try again in a minute.');
  } finally {
    audit('CHATBOT_TOOL_CALL', { customerId: me, tool: name, ...refs }); // BR-33: ids only, never the message text
  }
}
