// Chat model for the chatbot (LangChain). Providers, in order:
//   Ollama (free, open source, runs locally): CHAT_AI_PROVIDER=ollama + OLLAMA_BASE_URL (+ CHAT_AI_MODEL, default qwen2.5:3b).
//     Small local models get the tool results from the rule planner and write the answer (toolCalling: false).
//   Azure OpenAI: AZURE_OPENAI_ENDPOINT + AZURE_OPENAI_API_KEY (+ CHAT_AI_DEPLOYMENT or AZURE_OPENAI_CHAT_DEPLOYMENT)
//   OpenAI:       OPENAI_API_KEY (+ OPENAI_CHAT_MODEL)
//   CHAT_AI_PROVIDER=local, or nothing configured: rule-based planner only (BR-33).
// A failed call opens a 5-minute circuit so customers are not kept waiting on an unreachable endpoint.
import { AzureChatOpenAI, ChatOpenAI } from '@langchain/openai';
import { logger } from '@ims/common';

const env = (k, d) => (process.env[k] ? process.env[k] : d);
const COOL_DOWN_MS = 5 * 60_000;
const LOCAL_COOL_DOWN_MS = 60_000;

export function createChatLlm() {
  const forced = env('CHAT_AI_PROVIDER', '').toLowerCase();
  if (forced === 'local') return null;
  const common = { temperature: 0, maxTokens: 900, maxRetries: 1, timeout: 25_000 };
  if (forced === 'ollama' || (forced === '' && env('OLLAMA_BASE_URL'))) {
    const model = env('CHAT_AI_MODEL', 'qwen2.5:3b');
    const baseURL = `${env('OLLAMA_BASE_URL', 'http://localhost:11434').replace(/\/$/, '')}/v1`;
    return {
      name: `ollama:${model}`, local: true, toolCalling: false,
      chatModel: new ChatOpenAI({ apiKey: 'ollama', model, temperature: 0.1, maxTokens: 350, maxRetries: 0, timeout: Number(env('CHAT_AI_TIMEOUT_MS', '120000')), configuration: { baseURL } }),
    };
  }
  if ((forced === '' || forced === 'azure') && env('AZURE_OPENAI_ENDPOINT') && env('AZURE_OPENAI_API_KEY')) {
    const deployment = env('CHAT_AI_DEPLOYMENT', env('AZURE_OPENAI_CHAT_DEPLOYMENT', 'gpt-4o'));
    return {
      name: `langchain:azure-openai:${deployment}`,
      chatModel: new AzureChatOpenAI({
        azureOpenAIEndpoint: env('AZURE_OPENAI_ENDPOINT'), azureOpenAIApiKey: env('AZURE_OPENAI_API_KEY'),
        azureOpenAIApiDeploymentName: deployment, azureOpenAIApiVersion: env('AZURE_OPENAI_API_VERSION', '2024-10-21'), ...common,
      }),
    };
  }
  if ((forced === '' || forced === 'openai') && env('OPENAI_API_KEY')) {
    const model = env('OPENAI_CHAT_MODEL', 'gpt-4o-mini');
    return { name: `langchain:openai:${model}`, chatModel: new ChatOpenAI({ apiKey: env('OPENAI_API_KEY'), model, ...common }) };
  }
  return null;
}

let cached;
let downUntil = 0;
let lastError = null;

/** The configured model, or null when none is configured or it failed in the last 5 minutes. */
export function getChatLlm() {
  if (cached === undefined) {
    cached = createChatLlm();
    logger.info({ chatAi: cached?.name || 'rules-only' }, 'Customer chatbot model');
  }
  return cached && Date.now() >= downUntil ? cached : null;
}

export function markChatLlmDown(err) {
  downUntil = Date.now() + (cached?.local ? LOCAL_COOL_DOWN_MS : COOL_DOWN_MS);
  lastError = err?.message || String(err);
  logger.warn({ err: lastError }, 'Chatbot model failed; using the rule-based planner for a while');
}

export const chatLlmStatus = () => ({ configured: Boolean(cached), name: cached?.name || null, available: Boolean(cached) && Date.now() >= downUntil, lastError });

/** Tests inject a fake model (or null). */
export function setChatLlm(llm) { cached = llm; downUntil = 0; }
