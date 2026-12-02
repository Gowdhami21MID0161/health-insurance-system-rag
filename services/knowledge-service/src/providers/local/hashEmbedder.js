// Local embedding substitute: deterministic hashed bag-of-words + bigrams (no network).
// For development and tests only; production uses Azure OpenAI text-embedding-3-small.
import { createHash } from 'node:crypto';
import { terms } from './text.js';

export const LOCAL_DIMENSIONS = 1024;

function bucket(token) {
  return createHash('md5').update(token).digest().readUInt32LE(0) % LOCAL_DIMENSIONS;
}

export function embedOne(text) {
  const v = new Array(LOCAL_DIMENSIONS).fill(0);
  const t = terms(text);
  t.forEach((w, i) => {
    v[bucket(w)] += 1;
    if (i > 0) v[bucket(`${t[i - 1]}_${w}`)] += 0.5;
  });
  for (let i = 0; i < v.length; i += 1) v[i] = v[i] ? 1 + Math.log(v[i]) : 0;
  const norm = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => x / norm);
}

export const localEmbedder = {
  name: 'local-hash-embedder',
  model: 'local-hash-1024',
  dimensions: LOCAL_DIMENSIONS,
  async embed(texts) { return texts.map(embedOne); },
};
