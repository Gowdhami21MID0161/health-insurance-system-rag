// Azure OpenAI adapter: embeddings (text-embedding-3-small) + chat completions (gpt-4o).
import { AzureOpenAI, OpenAI } from 'openai';

const EMBED_BATCH = 16;

export function createOpenAIAnswerer({ apiKey, model, baseURL }) {
  const client = new OpenAI({ apiKey, baseURL, maxRetries: 5, timeout: 60_000 });
  return {
    name: `openai:${model}`,
    async generate(messages) {
      const res = await client.chat.completions.create({
        model, messages, temperature: 0, top_p: 1, max_tokens: 800,
      });
      return res.choices?.[0]?.message?.content || '';
    },
  };
}

export function createAzureOpenAI({ endpoint, apiKey, apiVersion, embeddingDeployment, chatDeployment, embeddingDimensions }) {
  const client = new AzureOpenAI({ endpoint, apiKey, apiVersion, maxRetries: 5, timeout: 60_000 });

  const embedder = {
    name: `azure-openai:${embeddingDeployment}`,
    model: embeddingDeployment,
    dimensions: embeddingDimensions,
    async embed(texts) {
      const vectors = [];
      for (let i = 0; i < texts.length; i += EMBED_BATCH) {
        const batch = texts.slice(i, i + EMBED_BATCH);
        // encoding_format 'float': the SDK otherwise requests base64 and decodes it itself; explicit floats are unambiguous.
        const res = await client.embeddings.create({ model: embeddingDeployment, input: batch, encoding_format: 'float' });
        res.data.sort((a, b) => a.index - b.index).forEach((d) => vectors.push(d.embedding));
      }
      return vectors;
    },
  };

  const answerer = {
    name: `azure-openai:${chatDeployment}`,
    async generate(messages) {
      const res = await client.chat.completions.create({
        model: chatDeployment, messages, temperature: 0, top_p: 1, max_tokens: 800,
      });
      return res.choices?.[0]?.message?.content || '';
    },
  };

  return { embedder, answerer };
}
