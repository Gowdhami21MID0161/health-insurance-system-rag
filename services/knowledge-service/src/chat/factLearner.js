// BR-34 automatic long-term memory: after every chat message, learn what the user said about themselves.
// 1. Rule extractor (instant, always on).  2. The local language model (Ollama), in the background, for anything the
// rules miss. Facts are saved one per topic (newer replaces older) in Postgres with an embedding.
import { HumanMessage, SystemMessage } from '@langchain/core/messages';
import { extractFacts, parseModelFacts } from '../domain/factExtractor.js';
import * as memoryStore from '../memory/store.js';
import { logger } from '@ims/common';

const ABOUT_SELF = /\b(i|i'm|im|i've|my|me|mine|we|our)\b/i;
const MODEL_PROMPT = 'You extract lasting personal facts a user states about THEMSELVES or their family in a health-insurance chat '
  + '(age, family members and their ages/health, health conditions, habits like smoking, city, job, language, preferences, plans like buying or renewing). '
  + 'Ignore questions, greetings, claim/policy numbers, anything about other customers, and secrets (passwords, OTP, card, Aadhaar, PAN). '
  + 'Reply ONLY with a JSON array like [{"topic":"family_father","fact":"Their father is 70 and has diabetes"}]. '
  + 'topic is a short snake_case key (age, city, language, occupation, health, smoker, family_<relation>, plan_<thing>, preference). Reply [] if there is nothing.';

/** Saves the rule facts now and returns them. learnWithModel() is called after the reply is sent, so it never slows the answer. */
export async function learnFromMessage({ userId, threadId = null, message, llm, store = memoryStore, background = true }) {
  const saved = await learnWithRules({ userId, threadId, message, store });
  const job = learnWithModel({ userId, threadId, message, llm, store, skip: saved.map((f) => f.topic) });
  if (!background) await job;
  return saved;
}

export async function learnWithRules({ userId, threadId = null, message, store = memoryStore }) {
  if (!ABOUT_SELF.test(message)) return [];
  const saved = [];
  for (const f of extractFacts(message)) {
    try { saved.push(await store.upsertFact(userId, f.topic, f.text, threadId)); } catch (err) { logger.warn({ err: err.message }, 'fact not saved'); }
  }
  return saved;
}

/** The local model reads the message for facts the rules missed (topics in skip are already saved). */
export async function learnWithModel({ userId, threadId = null, message, llm, store = memoryStore, skip = [] }) {
  const statement = ABOUT_SELF.test(message) && !/\?\s*$/.test(message.trim()) && message.split(/\s+/).length >= 3;
  if (llm && statement) {
    const job = (async () => {
      const reply = await llm.chatModel.invoke([new SystemMessage(MODEL_PROMPT), new HumanMessage(`User message: ${message.slice(0, 600)}`)]);
      const known = new Set(skip);
      for (const f of parseModelFacts(typeof reply.content === 'string' ? reply.content : '')) {
        if (!known.has(f.topic)) await store.upsertFact(userId, f.topic, f.text, threadId);
      }
    })().catch((err) => logger.warn({ err: err.message }, 'model fact learning skipped'));
    return job;
  }
  return undefined;
}
