// Language-model client for the claim agent. Reuses the knowledge-service variables:
//   Azure OpenAI / Azure AI Foundry: AZURE_OPENAI_ENDPOINT + AZURE_OPENAI_API_KEY (+ CLAIMS_AI_DEPLOYMENT or AZURE_OPENAI_CHAT_DEPLOYMENT)
//   OpenAI:                          OPENAI_API_KEY (+ OPENAI_CHAT_MODEL)
//   none / CLAIMS_AI_PROVIDER=local: rule-based analysis only (everything still works offline)
import { AzureOpenAI, OpenAI } from 'openai';
import { logger } from '@ims/common';

const env = (k, d) => (process.env[k] ? process.env[k] : d);

export function createLlm() {
  const forced = env('CLAIMS_AI_PROVIDER', '').toLowerCase();
  if (forced === 'local') return null;
  let client; let model; let name;
  if ((forced === '' || forced === 'azure') && env('AZURE_OPENAI_ENDPOINT') && env('AZURE_OPENAI_API_KEY')) {
    model = env('CLAIMS_AI_DEPLOYMENT', env('AZURE_OPENAI_CHAT_DEPLOYMENT', 'gpt-4o'));
    client = new AzureOpenAI({
      endpoint: env('AZURE_OPENAI_ENDPOINT'), apiKey: env('AZURE_OPENAI_API_KEY'),
      apiVersion: env('AZURE_OPENAI_API_VERSION', '2024-10-21'), maxRetries: 3, timeout: 60_000,
    });
    name = `azure-openai:${model}`;
  } else if ((forced === '' || forced === 'openai') && env('OPENAI_API_KEY')) {
    model = env('OPENAI_CHAT_MODEL', 'gpt-4o-mini');
    client = new OpenAI({ apiKey: env('OPENAI_API_KEY'), maxRetries: 3, timeout: 60_000 });
    name = `openai:${model}`;
  } else {
    return null;
  }
  return {
    name,
    /** Chat completion that must return a JSON object. Throws on malformed output. */
    async json(messages, { maxTokens = 1200 } = {}) {
      const res = await client.chat.completions.create({
        model, messages, temperature: 0, max_tokens: maxTokens, response_format: { type: 'json_object' },
      });
      const raw = res.choices?.[0]?.message?.content || '';
      const start = raw.indexOf('{');
      const end = raw.lastIndexOf('}');
      if (start < 0 || end < start) throw new Error('Model did not return JSON');
      return JSON.parse(raw.slice(start, end + 1));
    },
  };
}

let cached;
export function getLlm() {
  if (cached === undefined) {
    cached = createLlm();
    logger.info({ claimsAi: cached?.name || 'rules-only' }, cached ? 'Claim agent using a language model' : 'Claim agent running rule-based only (no AZURE_OPENAI_* or OPENAI_API_KEY)');
  }
  return cached;
}
