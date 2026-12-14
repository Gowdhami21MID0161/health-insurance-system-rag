// Azure OpenAI / OpenAI adapters built on LangChain: AzureOpenAIEmbeddings (text-embedding-3-small) for embeddings and
// AzureChatOpenAI / ChatOpenAI (gpt-4o) for answers. Each answerer exposes its LangChain `chatModel`, so the RAG chain
// (retrieval/ragChain.js) pipes straight into it; `generate(messages)` stays for callers that pass plain messages.
import { AzureChatOpenAI, AzureOpenAIEmbeddings, ChatOpenAI } from '@langchain/openai';
import { SystemMessage, HumanMessage, AIMessage } from '@langchain/core/messages';

const EMBED_BATCH = 16;

/** OpenAI-style {role, content} messages -> LangChain messages. */
export function toLangChainMessages(messages) {
  return messages.map(({ role, content }) => {
    if (role === 'system') return new SystemMessage(content);
    if (role === 'assistant') return new AIMessage(content);
    return new HumanMessage(content);
  });
}

/** Model reply content (string or content parts) -> plain text. */
export function replyText(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((p) => (typeof p === 'string' ? p : p?.text || '')).join('');
  return '';
}

/** Wrap a LangChain chat model as an answerer: { name, chatModel, generate(messages) }. */
export function answererFromChatModel(chatModel, name) {
  return {
    name,
    chatModel,
    async generate(messages) {
      const reply = await chatModel.invoke(toLangChainMessages(messages));
      return replyText(reply.content);
    },
  };
}

export function createOpenAIAnswerer({ apiKey, model, baseURL }) {
  const chatModel = new ChatOpenAI({
    apiKey, model, temperature: 0, topP: 1, maxTokens: 800, maxRetries: 5, timeout: 60_000,
    ...(baseURL ? { configuration: { baseURL } } : {}),
  });
  return answererFromChatModel(chatModel, `langchain:openai:${model}`);
}

export function createAzureOpenAI({ endpoint, apiKey, apiVersion, embeddingDeployment, chatDeployment, embeddingDimensions }) {
  // AzureOpenAIEmbeddings reads the endpoint only as a deployments base path (it ignores azureOpenAIEndpoint).
  const embeddings = new AzureOpenAIEmbeddings({
    azureOpenAIBasePath: `${String(endpoint).replace(/\/+$/, '')}/openai/deployments`,
    azureOpenAIApiKey: apiKey,
    azureOpenAIApiVersion: apiVersion,
    azureOpenAIApiDeploymentName: embeddingDeployment,
    dimensions: embeddingDimensions,
    batchSize: EMBED_BATCH,
    encodingFormat: 'float', // explicit floats, as before (the SDK default is base64)
    maxRetries: 5,
    timeout: 60_000,
  });
  const embedder = {
    name: `langchain:azure-openai:${embeddingDeployment}`,
    model: embeddingDeployment,
    dimensions: embeddingDimensions,
    embeddings,
    embed: (texts) => embeddings.embedDocuments(texts),
  };

  const chatModel = new AzureChatOpenAI({
    azureOpenAIEndpoint: endpoint,
    azureOpenAIApiKey: apiKey,
    azureOpenAIApiVersion: apiVersion,
    azureOpenAIApiDeploymentName: chatDeployment,
    temperature: 0,
    topP: 1,
    maxTokens: 800,
    maxRetries: 5,
    timeout: 60_000,
  });
  return { embedder, answerer: answererFromChatModel(chatModel, `langchain:azure-openai:${chatDeployment}`) };
}
