// The assistant's RAG pipeline as a LangChain chain (LCEL RunnableSequence):
//
//   retrieve (PolicyRetriever: hybrid search + BR-20 rerank -> LangChain Documents)
//     -> evidence gate (RunnableBranch: nothing relevant -> fallback answer, the model is never called)
//     -> prompt (numbered sources + strict grounding rules)
//     -> model (LangChain chat model: AzureChatOpenAI / ChatOpenAI; extractive answerer in local mode)
//     -> ground (citations must point at real sources)
//     -> validate (BR-31: drop sentences whose figures / policy numbers are not supported)
//
// Guardrails (BR-30) run before the chain in the handler; the chain returns the same answer shape as before,
// plus `pipeline` with the steps that ran.
import { RunnableSequence, RunnableLambda, RunnableBranch } from '@langchain/core/runnables';
import { BaseRetriever } from '@langchain/core/retrievers';
import { Document } from '@langchain/core/documents';
import { StringOutputParser } from '@langchain/core/output_parsers';
import { rerank } from '../domain/reranker.js';
import { buildMessages } from '../domain/promptBuilder.js';
import { groundAnswer, fallback } from '../domain/citations.js';
import { validateAnswer } from '../domain/guardrails.js';
import { toLangChainMessages } from '../providers/azure/openai.js';

/**
 * LangChain retriever over the knowledge index: embeds the question, runs hybrid search (vector + keyword),
 * adds a customer-scoped second search for the plan types they hold (BR-20), then reranks to the top N.
 */
export class PolicyRetriever extends BaseRetriever {
  lc_namespace = ['ims', 'knowledge', 'retrievers'];

  constructor({ providers, context = null, filter = {}, topK = 10, topN = 5 }) {
    super({});
    this.providers = providers;
    this.context = context;
    this.filter = filter;
    this.topK = topK;
    this.topN = topN;
    this.candidateCount = 0;
  }

  async _getRelevantDocuments(question) {
    const { providers, context, filter, topK, topN } = this;
    const [vector] = await providers.embedder.embed([question]);
    const searches = [providers.index.search({ text: question, vector, filter, top: topK })];
    const owned = [...new Set((context?.policies || []).map((p) => p.planType).filter(Boolean))];
    if (context?.role === 'Client' && owned.length && !filter.planType) {
      searches.push(providers.index.search({ text: question, vector, filter: { ...filter, planTypes: owned }, top: topK }));
    }
    const candidates = (await Promise.all(searches)).flat();
    this.candidateCount = new Set(candidates.map((c) => c.chunkId)).size;
    return rerank(candidates, { context, question, topN }).map((p) => new Document({ pageContent: p.text, metadata: p }));
  }
}

/** Document -> the passage object the prompt builder, citations and validator use. */
const toPassage = (doc) => ({ ...doc.metadata, text: doc.pageContent });

/** The model step: a LangChain chat model when one is configured, otherwise the local extractive answerer. */
function modelStep(answerer) {
  if (answerer.chatModel) {
    return RunnableSequence.from([
      RunnableLambda.from((s) => toLangChainMessages(s.messages)),
      answerer.chatModel,
      new StringOutputParser(),
    ]);
  }
  return RunnableLambda.from((s) => answerer.generate(s.messages, { question: s.question, passages: s.passages }));
}

/**
 * Build the chain for one request. Input: { question, context, filter }.
 * Output: { answer, citations, grounded, validation?, retrieval, pipeline }.
 */
export function buildRagChain({ providers, settings, context, filter = {} }) {
  const retriever = new PolicyRetriever({ providers, context, filter, topK: settings.retrieveTopK, topN: settings.answerTopN });
  const steps = [];

  const retrieve = RunnableLambda.from(async (input) => {
    const docs = await retriever.invoke(input.question);
    const passages = docs.map(toPassage);
    steps.push(`retrieve: ${retriever.candidateCount} candidates -> ${passages.length} passages`);
    return { ...input, passages, candidateCount: retriever.candidateCount };
  });

  // BR-16 evidence gate: don't ask the model when nothing relevant was retrieved.
  const noEvidence = (s) => {
    const best = Math.max(0, ...s.passages.map((p) => p.relevance || 0));
    return !s.passages.length || (s.passages[0].absolute && best < settings.minRelevance);
  };
  const fallbackAnswer = RunnableLambda.from((s) => {
    steps.push('evidence_gate: nothing relevant, model not called');
    return { ...fallback(), retrieval: { candidates: s.candidateCount, used: 0 } };
  });

  const prompt = RunnableLambda.from((s) => {
    steps.push(`prompt: ${s.passages.length} numbered sources`);
    return { ...s, messages: buildMessages({ question: s.question, passages: s.passages, context: s.context }) };
  });

  const generate = RunnableLambda.from(async (s) => {
    const raw = await modelStep(providers.answerer).invoke(s);
    steps.push(`model: ${providers.answerer.name}`);
    return { ...s, raw };
  });

  const groundAndValidate = RunnableLambda.from((s) => {
    const retrieval = { candidates: s.candidateCount, used: s.passages.length };
    const grounded = groundAnswer(s.raw, s.passages);
    if (!grounded.grounded) {
      steps.push('ground: no valid citation, fallback answer');
      return { ...grounded, retrieval };
    }
    // BR-31: drop sentences whose figures / policy numbers are not supported by the cited passages.
    const v = validateAnswer(grounded.answer, s.passages, s.context);
    const validation = { passed: v.passed, issues: v.issues, removedSentences: v.removedSentences };
    steps.push(`validate: ${v.removedSentences} sentence(s) removed`);
    if (!v.hasCitation) return { ...fallback(), validation, retrieval };
    return { ...groundAnswer(v.answer, s.passages), validation, retrieval };
  });

  const answerWithModel = RunnableSequence.from([prompt, generate, groundAndValidate]);
  const chain = RunnableSequence.from([
    retrieve,
    RunnableBranch.from([[noEvidence, fallbackAnswer], answerWithModel]),
    RunnableLambda.from((out) => ({ ...out, pipeline: { framework: 'langchain', steps: [...steps] } })),
  ]);
  return chain;
}
