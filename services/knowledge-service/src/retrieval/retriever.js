// Retrieval service: question → embedding → hybrid search (top K) → rerank (top N) → LLM → grounded answer.
// answerQuestion runs these steps as a LangChain chain (ragChain.js); retrievePassages serves the internal retrieve API.
import { rerank } from '../domain/reranker.js';
import { buildRagChain } from './ragChain.js';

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

/** Answer a question with the LangChain RAG chain (retrieval/ragChain.js). */
export async function answerQuestion({ question, context, filter = {}, providers, settings }) {
  return buildRagChain({ providers, settings, context, filter }).invoke({ question, context, filter });
}
