// Provider factory: Azure services in production, local substitutes for development and tests.
import path from 'node:path';
import { logger } from '@ims/common';
import { ragConfig } from '../config.js';
import { createAzureBlobStorage } from './azure/blobStorage.js';
import { createAzureOpenAI, createOpenAIAnswerer } from './azure/openai.js';
import { createAzureSearchIndex } from './azure/searchIndex.js';
import { createFileStorage } from './local/fileStorage.js';
import { localEmbedder } from './local/hashEmbedder.js';
import { createJsonIndex } from './local/jsonIndex.js';
import { localAnswerer } from './local/extractiveAnswerer.js';

let providers = null;

export function createProviders(mode = ragConfig.provider) {
  if (mode === 'azure') {
    const missing = ragConfig.missingAzureVars;
    if (missing.length) throw new Error(`RAG_PROVIDER=azure but these variables are missing: ${missing.join(', ')}`);
    const { embedder, answerer } = createAzureOpenAI(ragConfig.openai);
    return {
      mode,
      storage: createAzureBlobStorage(ragConfig.blob),
      embedder,
      index: createAzureSearchIndex(ragConfig.search, { dimensions: embedder.dimensions }),
      answerer,
    };
  }
  const dir = path.resolve(ragConfig.localDataDir);
  const openaiKey = mode === 'openai' ? ragConfig.openaiApiKey : null;
  if (mode === 'openai' && !openaiKey) throw new Error('RAG_PROVIDER=openai but OPENAI_API_KEY is missing');
  return {
    mode: openaiKey ? 'openai' : 'local',
    storage: createFileStorage({ dir, container: ragConfig.blob.container }),
    embedder: localEmbedder,
    index: createJsonIndex({ file: path.join(dir, 'knowledge-index.json') }),
    answerer: openaiKey
      ? createOpenAIAnswerer({ apiKey: openaiKey, model: ragConfig.openaiChatModel })
      : localAnswerer,
  };
}

/** Lazily created singleton, so importing the service (e.g. in the harness) never needs Azure credentials. */
export function getProviders() {
  if (!providers) {
    providers = createProviders();
    logger.info({ mode: providers.mode, storage: providers.storage.name, embedder: providers.embedder.name, index: providers.index.name, answerer: providers.answerer.name }, 'RAG providers ready');
    if (providers.mode === 'local') logger.warn('RAG running in LOCAL mode (no API keys). Answers are extractive. Set OPENAI_API_KEY for generated answers or configure AZURE_* for Azure.');
    if (providers.mode === 'openai') logger.info('RAG using the OpenAI API for answers with local document storage and search.');
  }
  return providers;
}
