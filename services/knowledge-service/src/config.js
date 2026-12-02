// RAG / Azure configuration for knowledge-service. Read lazily so tests can set env first.
const env = (k, d) => (process.env[k] === undefined || process.env[k] === '' ? d : process.env[k]);
const num = (k, d) => Number(env(k, d));

export const AZURE_VARS = [
  'AZURE_STORAGE_CONNECTION_STRING',
  'AZURE_OPENAI_ENDPOINT', 'AZURE_OPENAI_API_KEY',
  'AZURE_SEARCH_ENDPOINT', 'AZURE_SEARCH_API_KEY',
];

export const ragConfig = {
  /** 'azure', 'openai', or 'local'. Auto: prefer complete Azure config, then an OpenAI API key, then local. */
  get provider() {
    const explicit = env('RAG_PROVIDER', '').toLowerCase();
    if (explicit === 'azure' || explicit === 'openai' || explicit === 'local') return explicit;
    if (AZURE_VARS.every((k) => env(k))) return 'azure';
    return env('OPENAI_API_KEY') ? 'openai' : 'local';
  },
  get missingAzureVars() { return AZURE_VARS.filter((k) => !env(k)); },
  get blob() { return { connectionString: env('AZURE_STORAGE_CONNECTION_STRING'), container: env('AZURE_STORAGE_CONTAINER', 'insurance-documents') }; },
  get openai() {
    return {
      endpoint: env('AZURE_OPENAI_ENDPOINT'),
      apiKey: env('AZURE_OPENAI_API_KEY'),
      apiVersion: env('AZURE_OPENAI_API_VERSION', '2024-10-21'),
      embeddingDeployment: env('AZURE_OPENAI_EMBEDDING_DEPLOYMENT', 'text-embedding-3-small'),
      chatDeployment: env('AZURE_OPENAI_CHAT_DEPLOYMENT', 'gpt-4o'),
      embeddingDimensions: num('AZURE_OPENAI_EMBEDDING_DIMENSIONS', 1536),
    };
  },
  get openaiApiKey() { return env('OPENAI_API_KEY'); },
  get openaiChatModel() { return env('OPENAI_CHAT_MODEL', 'gpt-4o-mini'); },
  get search() {
    return {
      endpoint: env('AZURE_SEARCH_ENDPOINT'),
      apiKey: env('AZURE_SEARCH_API_KEY'),
      indexName: env('AZURE_SEARCH_INDEX', 'insurance-knowledge'),
      semanticRanker: env('AZURE_SEARCH_SEMANTIC_RANKER', 'false') === 'true',
    };
  },
  get chunkSize() { return num('RAG_CHUNK_SIZE', 1000); },
  get chunkOverlap() { return num('RAG_CHUNK_OVERLAP', 200); },
  get retrieveTopK() { return num('RAG_RETRIEVE_TOP_K', 10); },
  get answerTopN() { return num('RAG_ANSWER_TOP_N', 5); },
  /** Minimum relevance (0..1, normalised) of the best passage before the LLM is called (BR-16). */
  get minRelevance() { return num('RAG_MIN_RELEVANCE', 0.35); }, // measured: off-topic ≤ 0.25, relevant ≥ 0.45
  get maxUploadBytes() { return num('RAG_MAX_UPLOAD_MB', 20) * 1024 * 1024; },
  get localDataDir() { return env('RAG_LOCAL_DATA_DIR', '.data'); },
  get questionsPerWindow() { return num('RAG_RATE_LIMIT', 30); },
};
