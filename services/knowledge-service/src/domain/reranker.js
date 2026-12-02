// BR-20: rerank hybrid-search candidates (top K) into the passages sent to the LLM (top N). Pure.
//
// final = relativeRelevance (0..1, vs. best candidate) + priority boost
// Customer priority: (1) purchased ACTIVE policy docs, (2) other purchased policies,
//                    (3) claim guides for claim questions, (4) general documents.
// Admins: relevance only (search everything without bias).

export const BOOSTS = Object.freeze({ ACTIVE_POLICY: 0.30, OWNED_POLICY: 0.15, CLAIMS_GUIDE: 0.20, GENERAL: 0.05 });
const GENERAL = new Set(['FAQ', 'COVERAGE_RULES', 'GENERAL']);
const CLAIM_WORDS = /\b(claim|claims|cashless|reimburse\w*|settle\w*|pre-?auth\w*|hospital bill|discharge|tpa|intimat\w*)\b/i;

export const isClaimQuestion = (q) => CLAIM_WORDS.test(q || '');

export function priorityBoost(candidate, context, question) {
  if (context?.role !== 'Client') return 0;
  const policies = context.policies || [];
  const active = new Set(policies.filter((p) => p.status === 'ACTIVE').map((p) => p.planType));
  const owned = new Set(policies.map((p) => p.planType));
  if (candidate.planType && active.has(candidate.planType)) return BOOSTS.ACTIVE_POLICY;
  if (candidate.planType && owned.has(candidate.planType)) return BOOSTS.OWNED_POLICY;
  if (candidate.category === 'CLAIMS_GUIDE' && isClaimQuestion(question)) return BOOSTS.CLAIMS_GUIDE;
  if (GENERAL.has(candidate.category)) return BOOSTS.GENERAL;
  return 0;
}

/**
 * @param {Array<{chunkId:string, relevance:number}>} candidates  relevance in 0..1 (provider-normalised)
 * @returns top N candidates with `finalScore` and `boost`, best first
 */
export function rerank(candidates, { context, question, topN = 5 } = {}) {
  const unique = [...new Map(candidates.map((c) => [c.chunkId, c])).values()];
  const best = Math.max(0, ...unique.map((c) => c.relevance || 0));
  return unique
    .map((c) => {
      const boost = priorityBoost(c, context, question);
      const rel = best > 0 ? (c.relevance || 0) / best : 0;
      return { ...c, boost, finalScore: Math.round((rel + boost) * 10000) / 10000 };
    })
    .sort((a, b) => b.finalScore - a.finalScore || (b.relevance || 0) - (a.relevance || 0))
    .slice(0, topN);
}
