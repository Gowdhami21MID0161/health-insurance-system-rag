// Wire-contract test for the Azure adapters: the REAL Azure SDKs (Blob, OpenAI, AI Search) talk to a local
// fake HTTP server, so we verify request shapes (routes, auth headers, payloads) without cloud access.
import './setup.mjs';
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';

process.env.NO_PROXY = 'localhost,127.0.0.1';
process.env.no_proxy = 'localhost,127.0.0.1';

const seen = [];
const blobs = new Map();
let server;
let port;

before(async () => {
  server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks);
      const isJson = (req.headers['content-type'] || '').includes('json');
      const json = isJson && raw.length ? JSON.parse(raw) : null;
      seen.push({ m: req.method, u: req.url, json, h: req.headers });
      const send = (o, s = 200) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      const u = req.url;
      // ---- Azure OpenAI
      if (u.includes('/embeddings')) return send({ object: 'list', data: json.input.map((_, i) => ({ object: 'embedding', index: i, embedding: Array(1536).fill(0.01) })), model: 'text-embedding-3-small', usage: {} });
      if (u.includes('/chat/completions')) return send({ id: '1', object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: 'Covered after 9 months [1].' }, finish_reason: 'stop' }] });
      // ---- Azure AI Search
      if (u.startsWith("/indexes('insurance-knowledge')/docs/search.index")) return send({ value: json.value.map((d) => ({ key: d.chunkId, status: true, statusCode: 200 })) });
      if (u.startsWith("/indexes('insurance-knowledge')/docs/search.post.search")) {
        if (json.select === 'chunkId') return send({ value: [] });
        return send({ value: [{ '@search.score': 0.03, '@search.rerankerScore': 2.8, chunkId: 'c1', documentId: 'd1', fileName: 'FamilyHealthFloater.pdf', text: 'Maternity...', pageNumber: 2, section: '3. Maternity Add-on', category: 'PLAN_DOCUMENT', planType: 'FAMILY_FLOATER' }] });
      }
      if (u.startsWith("/indexes('insurance-knowledge')/docs/$count")) { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('42'); }
      if (u.startsWith("/indexes('insurance-knowledge')")) return send({ ...json });
      // ---- Azure Blob Storage (path-style, Azurite-like)
      if (u.startsWith('/devstoreaccount1/insurance-documents')) {
        const blobPath = decodeURIComponent(u.split('?')[0]);
        const headers = { 'x-ms-request-id': '1', 'x-ms-version': '2025-01-05', etag: '"0x1"', 'last-modified': new Date().toUTCString() };
        if (u.includes('restype=container')) { res.writeHead(201, headers); return res.end(); }
        if (req.method === 'PUT') { blobs.set(blobPath, raw); res.writeHead(201, headers); return res.end(); }
        if (req.method === 'GET' || req.method === 'HEAD') {
          const b = blobs.get(blobPath);
          if (!b) { res.writeHead(404, { ...headers, 'x-ms-error-code': 'BlobNotFound' }); return res.end(); }
          res.writeHead(200, { ...headers, 'content-length': b.length, 'content-type': 'application/pdf', 'x-ms-blob-type': 'BlockBlob' });
          return res.end(req.method === 'GET' ? b : undefined);
        }
        if (req.method === 'DELETE') { blobs.delete(blobPath); res.writeHead(202, { ...headers, 'x-ms-delete-type-permanent': 'true' }); return res.end(); }
      }
      return send({ error: { message: `unexpected ${req.method} ${u}` } }, 404);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  port = server.address().port;
});
after(() => server.close());

test('Azure OpenAI adapter: deployment routes, api-key auth, float embeddings in batches of 16, GPT-4o at temperature 0', async () => {
  const { createAzureOpenAI } = await import('../../services/knowledge-service/src/providers/azure/openai.js');
  const { embedder, answerer } = createAzureOpenAI({ endpoint: `http://localhost:${port}`, apiKey: 'test-key', apiVersion: '2024-10-21', embeddingDeployment: 'text-embedding-3-small', chatDeployment: 'gpt-4o', embeddingDimensions: 1536 });
  const vectors = await embedder.embed(Array.from({ length: 20 }, (_, i) => `chunk ${i}`));
  assert.equal(vectors.length, 20);
  assert.equal(vectors[0].length, 1536, 'text-embedding-3-small returns 1536 floats');
  const emb = seen.filter((s) => s.u.includes('/embeddings'));
  assert.equal(emb.length, 2, 'batched');
  assert.match(emb[0].u, /^\/openai\/deployments\/text-embedding-3-small\/embeddings\?api-version=2024-10-21/);
  assert.equal(emb[0].h['api-key'], 'test-key');
  assert.equal(emb[0].json.encoding_format, 'float');
  assert.equal(await answerer.generate([{ role: 'user', content: 'q' }]), 'Covered after 9 months [1].');
  const chat = seen.find((s) => s.u.includes('/chat/completions'));
  assert.match(chat.u, /^\/openai\/deployments\/gpt-4o\/chat\/completions/);
  assert.equal(chat.json.temperature, 0);
});

test('OpenAI API answerer: bearer API-key auth and configured model', async () => {
  const { createOpenAIAnswerer } = await import('../../services/knowledge-service/src/providers/azure/openai.js');
  const answerer = createOpenAIAnswerer({
    apiKey: 'test-openai-key',
    model: 'gpt-4o-mini',
    baseURL: `http://localhost:${port}/v1`,
  });
  assert.equal(await answerer.generate([{ role: 'user', content: 'q' }]), 'Covered after 9 months [1].');
  const chat = seen.find((s) => s.u === '/v1/chat/completions');
  assert.equal(chat.h.authorization, 'Bearer test-openai-key');
  assert.equal(chat.json.model, 'gpt-4o-mini');
  assert.equal(chat.json.temperature, 0);
});

test('OPENAI_API_KEY selects generated answers with local storage and search', async () => {
  const previousKey = process.env.OPENAI_API_KEY;
  const previousModel = process.env.OPENAI_CHAT_MODEL;
  process.env.OPENAI_API_KEY = 'test-openai-key';
  process.env.OPENAI_CHAT_MODEL = 'gpt-4o-mini';
  try {
    const { createProviders } = await import('../../services/knowledge-service/src/providers/index.js');
    const providers = createProviders('openai');
    assert.equal(providers.mode, 'openai');
    assert.equal(providers.answerer.name, 'langchain:openai:gpt-4o-mini');
    assert.equal(providers.embedder.name, 'local-hash-embedder');
    assert.match(providers.index.name, /^local-json-index:/);
    assert.equal(createProviders('local').mode, 'local', 'explicit local mode stays offline even if a key is set');
  } finally {
    if (previousKey === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previousKey;
    if (previousModel === undefined) delete process.env.OPENAI_CHAT_MODEL;
    else process.env.OPENAI_CHAT_MODEL = previousModel;
  }
});

test('Azure AI Search adapter: index schema, batch upload, hybrid + semantic query with filters, count', async () => {
  const { createAzureSearchIndex } = await import('../../services/knowledge-service/src/providers/azure/searchIndex.js');
  const index = createAzureSearchIndex(
    { endpoint: `http://localhost:${port}`, apiKey: 'search-key', indexName: 'insurance-knowledge', semanticRanker: true },
    { dimensions: 1536, clientOptions: { allowInsecureConnection: true } },
  );
  await index.ensure();
  const put = seen.find((s) => s.m === 'PUT' && s.u.startsWith("/indexes('insurance-knowledge')"));
  const emb = put.json.fields.find((f) => f.name === 'embedding');
  assert.equal(emb.dimensions, 1536);
  assert.equal(emb.vectorSearchProfile, 'vector-profile');
  assert.equal(put.h['api-key'], 'search-key');

  await index.upsert([{ chunkId: 'd1_0000', documentId: 'd1', fileName: 'F.pdf', text: 't', embedding: Array(1536).fill(0), section: '', pageNumber: 1, category: 'FAQ', planType: '' }]);
  assert.equal(seen.find((s) => s.u.includes('search.index')).json.value[0]['@search.action'], 'mergeOrUpload');

  const hits = await index.search({ text: 'maternity', vector: Array(1536).fill(0.1), filter: { planTypes: ['FAMILY_FLOATER'] }, top: 10 });
  const q = seen.find((s) => s.u.includes('search.post.search')).json;
  assert.equal(q.search, 'maternity');
  assert.equal(q.top, 10);
  assert.equal(q.filter, "search.in(planType, 'FAMILY_FLOATER', '|')");
  assert.equal(q.queryType, 'semantic');
  assert.equal(q.vectorQueries[0].kind, 'vector');
  assert.equal(q.vectorQueries[0].vector.length, 1536);
  assert.deepEqual([hits[0].fileName, hits[0].pageNumber, hits[0].relevance, hits[0].absolute], ['FamilyHealthFloater.pdf', 2, 0.7, true]);
  assert.equal((await index.stats()).chunks, 42);
  assert.equal(await index.deleteByDocument('d1'), 0);
});

test('Azure Blob Storage adapter: private container, upload with content type, download, delete', async () => {
  const { createAzureBlobStorage } = await import('../../services/knowledge-service/src/providers/azure/blobStorage.js');
  const key = Buffer.from('test-account-key-0123456789').toString('base64');
  const storage = createAzureBlobStorage({
    connectionString: `DefaultEndpointsProtocol=http;AccountName=devstoreaccount1;AccountKey=${key};BlobEndpoint=http://127.0.0.1:${port}/devstoreaccount1;`,
    container: 'insurance-documents',
  });
  const pdfBytes = Buffer.from('%PDF-1.7 test document');
  const { url } = await storage.put('doc-1/FAQ.pdf', pdfBytes, { contentType: 'application/pdf', metadata: { category: 'FAQ' } });
  assert.match(url, /\/devstoreaccount1\/insurance-documents\/doc-1\/FAQ\.pdf$/);
  const create = seen.find((s) => s.u.includes('restype=container'));
  assert.equal(create.h['x-ms-blob-public-access'], undefined, 'container is private');
  const upload = seen.find((s) => s.m === 'PUT' && s.u.includes('/doc-1/FAQ.pdf'));
  assert.equal(upload.h['x-ms-blob-content-type'], 'application/pdf');
  assert.equal(upload.h['x-ms-meta-category'], 'FAQ');
  assert.match(upload.h.authorization, /^SharedKey devstoreaccount1:/);
  assert.deepEqual(await storage.get('doc-1/FAQ.pdf'), pdfBytes);
  await storage.delete('doc-1/FAQ.pdf');
  assert.equal(blobs.size, 0, 'blob deleted (BR-21)');
});
