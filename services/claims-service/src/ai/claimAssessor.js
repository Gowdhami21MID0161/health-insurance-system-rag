// BR-24 assessment orchestration: deterministic checks decide; RAG policy wording + a language model explain.
import { config, serviceClient, logger } from '@ims/common';
import { assessClaim, ruleSummary } from '../domain/assessment.js';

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

export async function runAssessment({ customer, purchase, claim, approvedTotal, llm, now = new Date(), evidenceFn = retrievePolicyEvidence, history = [] }) {
  const result = assessClaim({ customer, purchase, claim, approvedTotal, now, history });
  const policyEvidence = await evidenceFn({ claim, purchase, facts: result.facts });
  let summary = ruleSummary(result, claim);
  let concerns = [];
  let engine = 'rules';
  if (llm) {
    const facts = {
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
    try {
      const out = await llm.json([{ role: 'system', content: SYSTEM }, { role: 'user', content: JSON.stringify(facts) }], { maxTokens: 700 });
      const llmSummary = typeof out.summary === 'string' ? out.summary.trim().slice(0, 2000) : '';
      if (llmSummary && !unsupportedFigures(llmSummary, facts).length) summary = llmSummary;
      else if (llmSummary) logger.warn({ unsupported: unsupportedFigures(llmSummary, facts) }, 'Claim assessment: model summary had unsupported figures, using rule summary (BR-31)');
      concerns = (Array.isArray(out.concerns) ? out.concerns : []).filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim().slice(0, 300))
        .filter((c) => !unsupportedFigures(c, facts).length).slice(0, 5);
      engine = `rules + ${llm.name}`;
    } catch (err) {
      logger.warn({ err: err.message }, 'Claim assessment: model explanation failed, using rule summary');
    }
  }
  return {
    decision: result.decision, // BR-24: always the rule engine's decision
    recommendedAmount: result.recommendedAmount,
    summary,
    checks: result.checks,
    adjustments: result.adjustments,
    missingDocuments: result.missingDocuments,
    tier: result.tier,
    claimHistory: result.claimHistory,
    concerns,
    policyEvidence,
    engine,
    assessedAt: now,
  };
}
