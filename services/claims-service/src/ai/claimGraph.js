// BR-24 claim assessment as a LangGraph workflow (StateGraph).
//
//   START -> rules -> policy_evidence --(model available?)--> explain -> validate --> END
//                                      \                                 \
//                                       +--(no model)--> rule_summary <---+--(model failed or text rejected)
//
// The decision and payable amount come ONLY from the deterministic rule engine (the `rules` node).
// The language model only writes the explanation, and the `validate` node drops any text with figures
// that are not in the facts it was given (BR-31). Every node appends to `steps`, returned as the workflow trace.
import { StateGraph, Annotation, START, END } from '@langchain/langgraph';
import { logger } from '@ims/common';
import { assessClaim, ruleSummary } from '../domain/assessment.js';

const last = (fallback) => Annotation({ reducer: (_, b) => b, default: fallback });

export const ClaimState = Annotation.Root({
  // inputs
  customer: last(() => null),
  purchase: last(() => null),
  claim: last(() => null),
  approvedTotal: last(() => 0),
  history: last(() => []),
  now: last(() => new Date()),
  // filled by the nodes
  result: last(() => null),          // rule-engine outcome (decision, amount, checks, ...)
  policyEvidence: last(() => []),    // RAG passages from the knowledge-service
  facts: last(() => null),           // what the model is allowed to use
  draft: last(() => null),           // raw model output before validation
  summary: last(() => ''),
  concerns: last(() => []),
  engine: last(() => 'rules'),
  steps: Annotation({ reducer: (a, b) => a.concat(b), default: () => [] }),
});

/** Facts handed to the model: the rule outcome, claim, policy, documents and the retrieved policy wording. */
export function claimFacts({ result, claim, purchase, customer, policyEvidence }) {
  return {
    decision: result.decision,
    estimatedPayable: result.recommendedAmount,
    claim: { type: claim.claimType, incidentDate: claim.incidentDate, claimed: claim.amount, description: claim.description },
    policy: { name: purchase.policyName, planType: purchase.category, sumInsured: purchase.sumInsured, start: purchase.startDate, end: purchase.endDate, addOns: purchase.addOns },
    customerName: customer?.name,
    checks: result.checks.map(({ label, status, detail }) => ({ label, status, detail })),
    adjustments: result.adjustments,
    documents: (claim.supportingDocuments || []).map((d) => ({ type: d.documentType, detected: d.analysis?.detectedType, summary: d.analysis?.summary, fields: d.analysis?.fields, redFlags: d.analysis?.redFlags })),
    policyWording: policyEvidence.map((p) => `[${p.n}] ${p.fileName} p${p.pageNumber}: ${p.snippet}`),
  };
}

/**
 * Build and compile the claim graph. Dependencies are injected so tests can pass a fake model / evidence source.
 * @param {{ llm?: {name:string, json:Function}|null, evidenceFn: Function, systemPrompt: string, unsupportedFigures: Function }} deps
 */
export function buildClaimGraph({ llm, evidenceFn, systemPrompt, unsupportedFigures }) {
  // 1. Deterministic rule engine (BR-24..BR-28): the only node that decides.
  const rules = (s) => {
    const result = assessClaim({ customer: s.customer, purchase: s.purchase, claim: s.claim, approvedTotal: s.approvedTotal, now: s.now, history: s.history });
    return { result, steps: [`rules: ${result.decision} (${result.checks.length} checks)`] };
  };

  // 2. RAG: policy wording for this claim from the knowledge-service.
  const policyEvidence = async (s) => {
    const evidence = await evidenceFn({ claim: s.claim, purchase: s.purchase, facts: s.result.facts });
    return { policyEvidence: evidence, steps: [`policy_evidence: ${evidence.length} passage(s)`] };
  };

  // 3a. Language model writes the explanation (never the decision).
  const explain = async (s) => {
    const facts = claimFacts({ ...s, policyEvidence: s.policyEvidence });
    try {
      const draft = await llm.json([{ role: 'system', content: systemPrompt }, { role: 'user', content: JSON.stringify(facts) }]);
      return { facts, draft, steps: [`explain: ${llm.name}`] };
    } catch (err) {
      logger.warn({ err: err.message }, 'Claim assessment: model explanation failed, using rule summary');
      return { facts, draft: null, steps: [`explain: failed (${String(err.message).slice(0, 60)})`] };
    }
  };

  // 3b. BR-31 validation: keep model text only if every figure in it exists in the facts.
  const validate = (s) => {
    const text = typeof s.draft?.summary === 'string' ? s.draft.summary.trim().slice(0, 2000) : '';
    const unsupported = text ? unsupportedFigures(text, s.facts) : [];
    const concerns = (Array.isArray(s.draft?.concerns) ? s.draft.concerns : [])
      .filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim().slice(0, 300))
      .filter((c) => !unsupportedFigures(c, s.facts).length).slice(0, 5);
    if (text && !unsupported.length) {
      return { summary: text, concerns, engine: `rules + ${llm.name}`, steps: ['validate: model summary accepted'] };
    }
    if (text) logger.warn({ unsupported }, 'Claim assessment: model summary had unsupported figures, using rule summary (BR-31)');
    return {
      summary: ruleSummary(s.result, s.claim), concerns, engine: `rules + ${llm.name}`,
      steps: [text ? `validate: model summary rejected (unsupported figures ${unsupported.join(', ')}); rule summary used` : 'validate: no model summary; rule summary used'],
    };
  };

  // 4. No model (or it failed): the rule engine's own plain-language summary.
  const ruleSummaryNode = (s) => ({ summary: ruleSummary(s.result, s.claim), steps: ['rule_summary'] });

  return new StateGraph(ClaimState)
    .addNode('rules', rules)
    .addNode('policy_evidence', policyEvidence)
    .addNode('explain', explain)
    .addNode('validate', validate)
    .addNode('rule_summary', ruleSummaryNode)
    .addEdge(START, 'rules')
    .addEdge('rules', 'policy_evidence')
    .addConditionalEdges('policy_evidence', () => (llm ? 'explain' : 'rule_summary'), ['explain', 'rule_summary'])
    .addConditionalEdges('explain', (s) => (s.draft ? 'validate' : 'rule_summary'), ['validate', 'rule_summary'])
    .addEdge('validate', END)
    .addEdge('rule_summary', END)
    .compile();
}

/** Run the graph for one claim and return the assessment record (same shape as before, plus the workflow trace). */
export async function runClaimGraph(input, deps) {
  const graph = buildClaimGraph(deps);
  const s = await graph.invoke(input);
  return {
    decision: s.result.decision, // BR-24: always the rule engine's decision
    recommendedAmount: s.result.recommendedAmount,
    summary: s.summary,
    checks: s.result.checks,
    adjustments: s.result.adjustments,
    missingDocuments: s.result.missingDocuments,
    tier: s.result.tier,
    claimHistory: s.result.claimHistory,
    concerns: s.concerns,
    policyEvidence: s.policyEvidence,
    engine: s.engine,
    workflow: { engine: 'langgraph', steps: s.steps },
    assessedAt: input.now,
  };
}
