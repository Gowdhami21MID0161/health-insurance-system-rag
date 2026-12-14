// Language-model client for the claim agent, built on LangChain chat models. Reuses the knowledge-service variables:
//   Azure OpenAI / Azure AI Foundry: AZURE_OPENAI_ENDPOINT + AZURE_OPENAI_API_KEY (+ CLAIMS_AI_DEPLOYMENT or AZURE_OPENAI_CHAT_DEPLOYMENT)
//   OpenAI:                          OPENAI_API_KEY (+ OPENAI_CHAT_MODEL)
//   none / CLAIMS_AI_PROVIDER=local: rule-based analysis only (everything still works offline)
import { AzureChatOpenAI, ChatOpenAI } from '@langchain/openai';
import { SystemMessage, HumanMessage, AIMessage } from '@langchain/core/messages';
import { logger } from '@ims/common';

const env = (k, d) => (process.env[k] ? process.env[k] : d);

/** OpenAI-style {role, content} messages (content may hold text + image_url parts) -> LangChain messages. */
export function toLangChainMessages(messages) {
  return messages.map(({ role, content }) => {
    if (role === 'system') return new SystemMessage(content);
    if (role === 'assistant') return new AIMessage(content);
    return new HumanMessage({ content });
  });
}

/** Parse the first {...} object in a model reply. Throws on malformed output. */
export function parseJsonReply(raw) {
  const text = typeof raw === 'string' ? raw : Array.isArray(raw) ? raw.map((p) => p?.text || '').join('') : String(raw ?? '');
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end < start) throw new Error('Model did not return JSON');
  return JSON.parse(text.slice(start, end + 1));
}

/**
 * Wrap any LangChain chat model (AzureChatOpenAI, ChatOpenAI, or a fake model in tests) in the small
 * interface the claim agent uses: { name, chatModel, json(messages) }.
 */
export function llmFromChatModel(chatModel, name) {
  return {
    name,
    chatModel,
    async json(messages) {
      // JSON mode per call; the token limit is set on the model (maxTokens) when it is created.
      const reply = await chatModel.invoke(toLangChainMessages(messages), { response_format: { type: 'json_object' } });
      return parseJsonReply(reply.content);
    },
  };
}

export function createLlm() {
  const forced = env('CLAIMS_AI_PROVIDER', '').toLowerCase();
  if (forced === 'local') return null;
  if ((forced === '' || forced === 'azure') && env('AZURE_OPENAI_ENDPOINT') && env('AZURE_OPENAI_API_KEY')) {
    const deployment = env('CLAIMS_AI_DEPLOYMENT', env('AZURE_OPENAI_CHAT_DEPLOYMENT', 'gpt-4o'));
    const chatModel = new AzureChatOpenAI({
      azureOpenAIEndpoint: env('AZURE_OPENAI_ENDPOINT'),
      azureOpenAIApiKey: env('AZURE_OPENAI_API_KEY'),
      azureOpenAIApiDeploymentName: deployment,
      azureOpenAIApiVersion: env('AZURE_OPENAI_API_VERSION', '2024-10-21'),
      temperature: 0,
      maxTokens: 1200,
      maxRetries: 3,
      timeout: 60_000,
    });
    return llmFromChatModel(chatModel, `langchain:azure-openai:${deployment}`);
  }
  if ((forced === '' || forced === 'openai') && env('OPENAI_API_KEY')) {
    const model = env('OPENAI_CHAT_MODEL', 'gpt-4o-mini');
    const chatModel = new ChatOpenAI({ apiKey: env('OPENAI_API_KEY'), model, temperature: 0, maxTokens: 1200, maxRetries: 3, timeout: 60_000 });
    return llmFromChatModel(chatModel, `langchain:openai:${model}`);
  }
  return null;
}

let cached;
export function getLlm() {
  if (cached === undefined) {
    cached = createLlm();
    logger.info({ claimsAi: cached?.name || 'rules-only' }, cached ? 'Claim agent using a LangChain chat model' : 'Claim agent running rule-based only (no AZURE_OPENAI_* or OPENAI_API_KEY)');
  }
  return cached;
}
