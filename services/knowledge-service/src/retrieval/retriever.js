// Retrieval service: question → embedding → hybrid search (top K) → rerank (top N) → LLM → grounded answer.
import { rerank } from '../domain/reranker.js';
import { buildMessages } from '../domain/promptBuilder.js';
import { groundAnswer, fallback } from '../domain/citations.js';
import { validateAnswer } from '../domain/guardrails.js';

export async function retrievePassages({ question, context, filter = {}, providers, topK = 10, topN = 5 }) {
  const [vector] = await providers.embedder.embed([question]);
  const searches = [providers.index.search({ text: question, vector, filter, top: topK })];
  // BR-20: customers get a second query restricted to the plan types they hold, so their own
  // policy wording always reaches the reranker even when other documents score higher.
  const owned = [...new Set((context?.policies || []).map((p) => p.planType).filter(Boolean))];
  if (context?.role === 'Client' && owned.length && !filter.planType) {
    searches.push(providers.index.search({ text: question, vector, filter: { ...filter, planTypes: owned }, top: topK }));
  }
  const candidates = (await Promise.all(searches)).flat();
  return { candidateCount: new Set(candidates.map((c) => c.chunkId)).size, passages: rerank(candidates, { context, question, topN }) };
}

export async function answerQuestion({ question, context, filter, providers, settings }) {
  const { passages, candidateCount } = await retrievePassages({
    question, context, filter, providers, topK: settings.retrieveTopK, topN: settings.answerTopN,
  });
  const best = Math.max(0, ...passages.map((p) => p.relevance || 0));
  // BR-16 evidence gate: don't ask the model when nothing relevant was retrieved.
  if (!passages.length || (passages[0].absolute && best < settings.minRelevance)) {
    return { ...fallback(), retrieval: { candidates: candidateCount, used: 0 } };
  }
  const raw = await providers.answerer.generate(buildMessages({ question, passages, context }), { question, passages });
  const grounded = groundAnswer(raw, passages);
  const retrieval = { candidates: candidateCount, used: passages.length };
  if (!grounded.grounded) return { ...grounded, retrieval };
  // BR-31: drop sentences whose figures / policy numbers are not supported by the cited passages
  const v = validateAnswer(grounded.answer, passages, context);
  const validation = { passed: v.passed, issues: v.issues, removedSentences: v.removedSentences };
  if (!v.hasCitation) return { ...fallback(), validation, retrieval };
  return { ...groundAnswer(v.answer, passages), validation, retrieval };
}
