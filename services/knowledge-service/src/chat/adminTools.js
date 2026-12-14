// BR-35 admin chatbot tools: read-only lookups across customers, policies and claims, plus the claim queue and
// policy-document search. Same result shape as chat/tools.js.
import { config, serviceClient, audit } from '@ims/common';
import { policyCard, claimCard } from '../domain/chatRecords.js';
import { customerCard, adminClaimAdvice } from '../domain/adminChat.js';
import { retrievePassages } from '../retrieval/retriever.js';
import { getProviders } from '../providers/index.js';
import { ragConfig } from '../config.js';

const CLAIM_NO = /^CLM-\d{4}-\d{6}$/;
const POLICY_NO = /^POL-[A-Z0-9-]{4,40}$/;
const OID = /^[a-f0-9]{24}$/;

export const ADMIN_TOOL_SCHEMAS = [
  { name: 'claims_queue', description: 'Claim counts by status and the oldest claims waiting for the claims team.', parameters: { type: 'object', additionalProperties: false, properties: {} } },
  { name: 'find_customer', description: 'Find customers by name, email or phone. Returns up to 10 with id, masked phone, account and KYC status.', parameters: { type: 'object', additionalProperties: false, required: ['query'], properties: { query: { type: 'string' } } } },
  { name: 'customer_overview', description: "One customer's account, KYC status, policies and claims, by customer id (from find_customer).", parameters: { type: 'object', additionalProperties: false, required: ['customerId'], properties: { customerId: { type: 'string' } } } },
  { name: 'get_claim', description: 'Any claim by number (CLM-YYYY-NNNNNN): customer, status, AI assessment with failed / warning checks, documents, timeline and what to review.', parameters: { type: 'object', additionalProperties: false, required: ['claimNumber'], properties: { claimNumber: { type: 'string' } } } },
  { name: 'get_policy', description: 'Any purchased policy by number (POL-...), its customer and the claims on it.', parameters: { type: 'object', additionalProperties: false, required: ['policyNumber'], properties: { policyNumber: { type: 'string' } } } },
  { name: 'search_policy_docs', description: 'Search the policy documents and rules (waiting periods, exclusions, co-pay, documents, claim rules). Returns numbered passages to cite as [n].', parameters: { type: 'object', additionalProperties: false, required: ['question'], properties: { question: { type: 'string' } } } },
  { name: 'save_note', description: 'Save a long-term note for this admin (only when they ask you to remember something). Never passwords, OTPs, card, Aadhaar or PAN numbers.', parameters: { type: 'object', additionalProperties: false, required: ['text'], properties: { text: { type: 'string' } } } },
].map((f) => ({ type: 'function', function: f }));

export function adminDeps(user) {
  const users = serviceClient(config.services.user, { timeoutMs: 5000 });
  const policy = serviceClient(config.services.policy, { timeoutMs: 5000 });
  const claims = serviceClient(config.services.claims, { timeoutMs: 5000 });
  return {
    userId: user.id,
    queue: () => claims.get('/internal/claims/queue'),
    searchCustomers: (q) => users.get(`/internal/customers/search?q=${encodeURIComponent(q)}`),
    getUser: (id) => users.get(`/internal/users/${id}`),
    purchases: (id) => policy.get(`/internal/users/${id}/purchases`),
    purchaseByNumber: (n) => policy.get(`/internal/purchases/by-number/${encodeURIComponent(n)}`),
    claims: (id) => claims.get(`/internal/users/${id}/claims`),
    claimByNumber: (n) => claims.get(`/internal/claims/by-number/${encodeURIComponent(n)}`),
    searchDocs: async (question) => (await retrievePassages({ question, context: { role: 'Admin', policies: [] }, providers: getProviders(), topK: ragConfig.retrieveTopK, topN: 4 })).passages,
  };
}

const fail = (message) => ({ ok: false, data: { error: message }, sources: [], actions: [], used: {} });
const brief = (c) => ({ claimNumber: c.claimNumber, status: c.status, type: c.type, amount: c.amount, incidentDate: c.incidentDate, policyNumber: c.policyNumber, aiDecision: c.aiDecision });
const nf = (e) => (e?.status === 404 ? null : Promise.reject(e));
const cust = (c) => ({ kind: 'CUSTOMER', label: c.name, ref: c.customerId });

export async function runAdminTool(name, input = {}, { deps, saveNote } = {}) {
  const refs = {};
  try {
    switch (name) {
      case 'claims_queue': {
        const q = await deps.queue();
        const waiting = (q.waiting || []).map(claimCard);
        return { ok: true, data: { counts: q.counts, waiting: waiting.map(brief) }, sources: [{ kind: 'QUEUE', label: 'Claims queue', ref: 'queue' }], actions: [{ label: 'Open Claims', to: '/admin/claims' }], used: {}, queue: { counts: q.counts, waiting } };
      }
      case 'find_customer': {
        const q = String(input.query || '').trim();
        if (q.length < 2) return fail('Give at least 2 characters of a name, email or phone.');
        const found = (await deps.searchCustomers(q)).map(customerCard);
        const used = found.length === 1 ? { customerId: found[0].customerId, customerName: found[0].name } : {};
        if (found.length === 1) {
          const id = found[0].customerId;
          const [p, c] = await Promise.all([deps.purchases(id), deps.claims(id)]);
          const policies = p.map(policyCard); const claims = c.map(claimCard);
          return { ok: true, data: { customers: found, policies: policies.map(({ ownerId, purchaseId, ...x }) => x), claims: claims.map(brief) }, sources: [cust(found[0])], actions: [{ label: `Open ${found[0].name}`, to: `/admin/customers?search=${encodeURIComponent(found[0].email)}` }], used, found, policies, claims };
        }
        return { ok: true, data: { customers: found }, sources: found.map(cust), actions: [], used, found };
      }
      case 'customer_overview': {
        const id = String(input.customerId || '');
        if (!OID.test(id)) return fail('Use the customer id from find_customer.');
        refs.customerId = id;
        const u = await deps.getUser(id).catch(nf);
        if (!u) return fail('Customer not found.');
        const c0 = customerCard(u);
        const [p, c] = await Promise.all([deps.purchases(id), deps.claims(id)]);
        const policies = p.map(policyCard); const claims = c.map(claimCard);
        return { ok: true, data: { customer: c0, policies: policies.map(({ ownerId, purchaseId, ...x }) => x), claims: claims.map(brief) }, sources: [cust(c0)], actions: [{ label: `Open ${c0.name}`, to: `/admin/customers?search=${encodeURIComponent(c0.email)}` }], used: { customerId: id, customerName: c0.name }, found: [c0], policies, claims };
      }
      case 'get_claim': {
        const n = String(input.claimNumber || '').toUpperCase();
        if (!CLAIM_NO.test(n)) return fail('Claim numbers look like CLM-2026-000044.');
        refs.claimNumber = n;
        const raw = await deps.claimByNumber(n).catch(nf);
        if (!raw) return fail(`Claim ${n} was not found.`);
        const claim = claimCard(raw);
        const owner = raw.userId ? customerCard(await deps.getUser(String(raw.userId)).catch(() => null)) : null;
        const advice = adminClaimAdvice(claim);
        const { ownerId, ...visible } = claim;
        return {
          ok: true, data: { claim: visible, customer: owner, review: advice.steps }, sources: [{ kind: 'CLAIM', label: n, ref: n }, ...(owner ? [cust(owner)] : [])], actions: advice.actions,
          used: { claimNumber: n, claimId: claim.claimId, policyNumber: claim.policyNumber, ...(owner ? { customerId: owner.customerId, customerName: owner.name } : {}) }, claim, owner,
        };
      }
      case 'get_policy': {
        const n = String(input.policyNumber || '').toUpperCase();
        if (!POLICY_NO.test(n)) return fail('Policy numbers look like POL-IN-2026-46476311.');
        refs.policyNumber = n;
        const raw = await deps.purchaseByNumber(n).catch(nf);
        if (!raw) return fail(`Policy ${n} was not found.`);
        const policy = policyCard(raw);
        const owner = customerCard(await deps.getUser(String(raw.userId)).catch(() => null));
        const onPolicy = (await deps.claims(String(raw.userId))).filter((c) => String(c.purchaseId) === policy.purchaseId).map(claimCard).map(brief);
        const { ownerId, purchaseId, ...visible } = policy;
        return { ok: true, data: { policy: visible, customer: owner, claims: onPolicy }, sources: [{ kind: 'POLICY', label: n, ref: n }, ...(owner ? [cust(owner)] : [])], actions: owner ? [{ label: `Open ${owner.name}`, to: `/admin/customers?search=${encodeURIComponent(owner.email)}` }] : [], used: { policyNumber: n, ...(owner ? { customerId: owner.customerId, customerName: owner.name } : {}) }, policy, owner, onPolicy };
      }
      case 'search_policy_docs': {
        const q = String(input.question || '').trim();
        if (q.length < 3) return fail('Ask a question about the policy rules.');
        const passages = await deps.searchDocs(q);
        return {
          ok: true, data: { passages: passages.map((p, i) => ({ n: i + 1, document: p.fileName, page: p.pageNumber, text: String(p.text || '').slice(0, 1200) })) },
          sources: passages.map((p, i) => ({ kind: 'DOCUMENT', label: `[${i + 1}] ${p.fileName}${p.pageNumber ? ` p.${p.pageNumber}` : ''}`, ref: p.documentId || p.fileName })), actions: [], used: {}, passages,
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
    return fail('I could not load those records right now. Please try again in a minute.');
  } finally {
    audit('ADMIN_CHATBOT_TOOL_CALL', { adminId: String(deps.userId), tool: name, ...refs }); // BR-35: ids only
  }
}
