// Local vector index substitute: hybrid retrieval (cosine similarity + keyword coverage) over chunks
// persisted to a JSON file. Development / tests only; production uses Azure AI Search.
import fs from 'node:fs';
import path from 'node:path';
import { terms } from './text.js';

const cosine = (a, b) => { let s = 0; for (let i = 0; i < a.length; i += 1) s += a[i] * b[i]; return s; };

function matches(chunk, f = {}) {
  if (f.documentId && chunk.documentId !== f.documentId) return false;
  if (f.category && chunk.category !== f.category) return false;
  if (f.planType && chunk.planType !== f.planType) return false;
  if (f.planTypes?.length && !f.planTypes.includes(chunk.planType)) return false;
  return true;
}

export function createJsonIndex({ file } = {}) {
  let chunks = new Map();
  if (file && fs.existsSync(file)) {
    for (const c of JSON.parse(fs.readFileSync(file, 'utf8'))) chunks.set(c.chunkId, c);
  }
  const persist = () => {
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify([...chunks.values()]));
    fs.renameSync(tmp, file); // atomic replace
  };

  return {
    name: `local-json-index${file ? `:${path.basename(file)}` : ':memory'}`,
    async ensure() {},
    async upsert(list) { for (const c of list) chunks.set(c.chunkId, c); persist(); },
    async deleteByDocument(documentId) {
      let removed = 0;
      for (const [id, c] of chunks) if (c.documentId === documentId) { chunks.delete(id); removed += 1; }
      persist();
      return removed;
    },
    async search({ text, vector, filter, top = 10 }) {
      const q = [...new Set(terms(text))];
      // IDF weights over the whole index: rare terms matter more, and a query term that appears in
      // NO document (e.g. "car") carries the highest weight, so off-topic questions score low.
      const bags = new Map([...chunks.values()].map((c) => [c.chunkId, new Set(terms(`${c.text} ${c.section || ''} ${c.fileName}`))]));
      const n = bags.size || 1;
      const idf = Object.fromEntries(q.map((t) => {
        let df = 0;
        for (const b of bags.values()) if (b.has(t)) df += 1;
        return [t, Math.log(1 + n / (df + 0.5))];
      }));
      const totalWeight = q.reduce((s, t) => s + idf[t], 0) || 1;
      return [...chunks.values()]
        .filter((c) => matches(c, filter))
        .map((c) => {
          const bag = bags.get(c.chunkId);
          const coverage = q.reduce((s, t) => s + (bag.has(t) ? idf[t] : 0), 0) / totalWeight;
          const relevance = 0.5 * Math.max(0, cosine(vector, c.embedding)) + 0.5 * coverage;
          const { embedding, ...doc } = c;
          return { ...doc, relevance: Math.round(relevance * 10000) / 10000, absolute: true };
        })
        .filter((c) => c.relevance > 0)
        .sort((a, b) => b.relevance - a.relevance)
        .slice(0, top);
    },
    async stats() { return { chunks: chunks.size }; },
    _all: () => [...chunks.values()],
  };
}
