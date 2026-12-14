// BR-24 assessment orchestration: deterministic checks decide; RAG policy wording + a language model explain.
// The steps run as a LangGraph workflow (claimGraph.js).
import { config, serviceClient, logger } from '@ims/common';
import { runClaimGraph } from './claimGraph.js';

/** Policy wording relevant to this claim, from the knowledge-service (RAG). Empty on any failure. */
export async function retrievePolicyEvidence({ claim, purchase, facts }) {
  const query = [
    `${claim.claimType.replace(/_/g, ' ').toLowerCase()} claim under ${purchase.policyName}`,
    facts.diagnosis && `for ${facts.diagnosis}`,
    'coverage, waiting period, exclusions, co-payment, sub-limits and documents required',
  ].filter(Boolean).join(' ');
  try {
    const knowledge = serviceClient(config.services.knowledge, { timeoutMs: 20_000 });
    const [plan, general] = await Promise.all([
      knowledge.post('/internal/knowledge/retrieve', { query, planType: purchase.category, top: 3 }),
      knowledge.post('/internal/knowledge/retrieve', { query, top: 3 }),
    ]);
    const seen = new Set();
    return [...(plan.results || []), ...(general.results || [])]
      .filter((p) => !seen.has(p.chunkId) && seen.add(p.chunkId))
      .slice(0, 5)
      .map((p, i) => ({ n: i + 1, fileName: p.fileName, pageNumber: p.pageNumber, section: p.section, snippet: String(p.text || '').slice(0, 600) }));
  } catch (err) {
    logger.warn({ err: err.message }, 'Claim assessment: policy wording unavailable (knowledge-service)');
    return [];
  }
}

const SYSTEM = `You are SecureLife's claim assessment assistant. A rule engine has ALREADY decided the outcome of a health-insurance claim.
You must NOT change, soften or contradict that decision or the estimated amount. Your job:
1. "summary": explain the outcome to the customer in 3-5 plain sentences, citing policy wording as [n] where it supports a point.
2. "concerns": up to 5 short points the human claims team should double-check (inconsistencies between documents, unusual amounts, unclear dates, possible pre-existing conditions). Empty array if none.
Return ONLY JSON: {"summary": string, "concerns": string[]}. Use only the facts provided; never invent figures.`;

// BR-31: every figure in model-written text must exist in the facts it was given; otherwise the text is dropped.
export function unsupportedFigures(text, facts) {
  const factDigits = JSON.stringify(facts).replace(/[,\s]/g, '');
  const figures = String(text || '').match(/\d[\d,]*(?:\.\d+)?/g) || [];
  return figures.map((x) => x.replace(/,/g, '')).filter((x) => x.length >= 2 && !factDigits.includes(x));
}

/**
 * Run the BR-24 assessment as a LangGraph workflow (see claimGraph.js):
 * rules -> policy_evidence (RAG) -> explain (LangChain chat model) -> validate (BR-31), or rule_summary without a model.
 */
export async function runAssessment({ customer, purchase, claim, approvedTotal, llm, now = new Date(), evidenceFn = retrievePolicyEvidence, history = [] }) {
  return runClaimGraph(
    { customer, purchase, claim, approvedTotal, now, history },
    { llm: llm || null, evidenceFn, systemPrompt: SYSTEM, unsupportedFigures },
  );
}
