// RAG verification: pure rule tests (BR-16..21) + an end-to-end ingestion → retrieval → grounded-answer
// run over the 9 real knowledge-base PDFs using the local providers (no Azure, no network).
import './setup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { ROOT } from '../lib.mjs';
import { uploadViolation, sanitizeFileName, blobNameFor } from '../../services/knowledge-service/src/domain/uploadRules.js';
import { cleanPages } from '../../services/knowledge-service/src/domain/textCleaner.js';
import { chunkPages } from '../../services/knowledge-service/src/domain/chunker.js';
import { rerank, BOOSTS } from '../../services/knowledge-service/src/domain/reranker.js';
import { groundAnswer, extractCitations } from '../../services/knowledge-service/src/domain/citations.js';
import { buildMessages, SYSTEM_PROMPT } from '../../services/knowledge-service/src/domain/promptBuilder.js';
import { FALLBACK_ANSWER } from '../../services/knowledge-service/src/domain/constants.js';
import { ingestDocument } from '../../services/knowledge-service/src/ingestion/pipeline.js';
import { answerQuestion } from '../../services/knowledge-service/src/retrieval/retriever.js';
import { localEmbedder } from '../../services/knowledge-service/src/providers/local/hashEmbedder.js';
import { createJsonIndex } from '../../services/knowledge-service/src/providers/local/jsonIndex.js';
import { localAnswerer } from '../../services/knowledge-service/src/providers/local/extractiveAnswerer.js';
import { buildFilter, indexDefinition } from '../../services/knowledge-service/src/providers/azure/searchIndex.js';

const pdf = (name) => fs.readFileSync(path.join(ROOT, 'docs/knowledge-base', name));
const passage = (o) => ({ chunkId: o.id, documentId: `d-${o.id}`, fileName: o.file || 'Doc.pdf', text: o.text || 'text', pageNumber: o.page || 1, section: '', category: o.category, planType: o.planType, relevance: o.rel ?? 0.5, absolute: true });

// ------------------------------------------------------------------ BR-18 upload rules
test('BR-18 only real PDFs up to the size limit with a category are accepted', () => {
  const file = (over = {}) => ({ buffer: Buffer.from('%PDF-1.7 test'), size: 100, originalname: 'FAQ.pdf', ...over });
  assert.equal(uploadViolation({ file: file(), category: 'FAQ' }), null);
  assert.equal(uploadViolation({ file: file({ originalname: 'evil.exe' }), category: 'FAQ' }).rule, 'BR-18');
  assert.equal(uploadViolation({ file: file({ buffer: Buffer.from('MZ fake pdf') }), category: 'FAQ' }).rule, 'BR-18', 'magic bytes checked');
  assert.equal(uploadViolation({ file: file({ size: 30 * 1048576 }), category: 'FAQ' }).status, 413);
  assert.equal(uploadViolation({ file: file(), category: 'NOPE' }).status, 400);
  assert.equal(uploadViolation({ file: file(), category: 'PLAN_DOCUMENT' }).status, 400, 'plan documents need a planType');
  assert.equal(sanitizeFileName('../../etc/passwd/FAQ.pdf'), 'FAQ.pdf', 'path components stripped');
  assert.equal(blobNameFor('abc', 'FAQ.pdf'), 'abc/FAQ.pdf');
});

// ------------------------------------------------------------------ BR-19 cleaning + chunking
test('BR-19 chunks are <= 1000 chars with ~200 overlap, carry page numbers and sections', () => {
  const para = (n) => Array.from({ length: n }, (_, i) => `Sentence number ${i} explains a covered benefit in detail.`).join(' ');
  const pages = cleanPages([`1. Benefits\n${para(40)}\nSecureLife | Page 1 of 2`, `2. Exclusions\n${para(40)}\nSecureLife | Page 2 of 2`]);
  assert.ok(!pages.join(' ').includes('Page 1 of 2'), 'running footer removed');
  const chunks = chunkPages(pages, { chunkSize: 1000, overlap: 200 });
  assert.ok(chunks.length >= 4);
  for (const c of chunks) assert.ok(c.text.length <= 1000, `chunk ${c.index} is ${c.text.length} chars`);
  for (let i = 1; i < chunks.length; i += 1) {
    const tail = chunks[i - 1].text.slice(-120);
    assert.ok(chunks[i].text.includes(tail.slice(-60)) || chunks[i - 1].text.includes(chunks[i].text.slice(0, 60)), `chunk ${i} overlaps the previous one`);
    assert.match(chunks[i].text, /^\S/, 'chunks start on a word boundary');
  }
  assert.equal(chunks[0].pageNumber, 1);
  assert.equal(chunks.at(-1).pageNumber, 2);
  assert.equal(chunks.at(-1).section, '2. Exclusions');
  assert.throws(() => chunkPages(pages, { chunkSize: 100, overlap: 100 }));
});

// ------------------------------------------------------------------ BR-20 prioritisation
test('BR-20 customer priority: active policy > owned policy > claims guide (claim questions) > general', () => {
  const ctx = { role: 'Client', policies: [{ planType: 'SENIOR_CITIZEN', status: 'ACTIVE' }, { planType: 'TOP_UP', status: 'EXPIRED' }] };
  const cands = [
    passage({ id: 'other', category: 'PLAN_DOCUMENT', planType: 'INDIVIDUAL', rel: 0.9 }),
    passage({ id: 'faq', category: 'FAQ', rel: 0.8 }),
    passage({ id: 'claims', category: 'CLAIMS_GUIDE', rel: 0.8 }),
    passage({ id: 'owned', category: 'PLAN_DOCUMENT', planType: 'TOP_UP', rel: 0.8 }),
    passage({ id: 'active', category: 'PLAN_DOCUMENT', planType: 'SENIOR_CITIZEN', rel: 0.8 }),
  ];
  const order = rerank(cands, { context: ctx, question: 'How do I make a claim?', topN: 5 }).map((c) => c.chunkId);
  assert.deepEqual(order, ['active', 'claims', 'owned', 'other', 'faq']);
  assert.equal(rerank(cands, { context: ctx, question: 'What is covered?', topN: 5 })[0].chunkId, 'active');
  const top = rerank([...cands, ...cands.map((c) => ({ ...c, chunkId: `${c.chunkId}2` }))], { context: ctx, question: 'q', topN: 5 });
  assert.equal(top.length, 5, 'top 10 reranked to top 5');
  assert.ok(BOOSTS.ACTIVE_POLICY > BOOSTS.CLAIMS_GUIDE && BOOSTS.CLAIMS_GUIDE > BOOSTS.OWNED_POLICY - 0.1 && BOOSTS.OWNED_POLICY > BOOSTS.GENERAL);
});

test('BR-20 admins search all documents without bias', () => {
  const cands = [passage({ id: 'plan', category: 'PLAN_DOCUMENT', planType: 'SENIOR_CITIZEN', rel: 0.5 }), passage({ id: 'faq', category: 'FAQ', rel: 0.6 })];
  const out = rerank(cands, { context: { role: 'Admin', policies: [] }, question: 'q' });
  assert.deepEqual(out.map((c) => c.chunkId), ['faq', 'plan']);
  assert.ok(out.every((c) => c.boost === 0));
});

// ------------------------------------------------------------------ BR-16 / BR-17 grounding + citations
test('BR-17 citations map [n] markers to document name and page; invalid markers dropped', () => {
  const ps = [passage({ id: 'a', file: 'SeniorCitizenCare.pdf', page: 2 }), passage({ id: 'b', file: 'FAQ.pdf', page: 1 })];
  const out = groundAnswer('Co-payment is 20% [1]. Waived by add-on [1, 2]. Made up [7].', ps);
  assert.equal(out.grounded, true);
  assert.deepEqual(out.citations.map((c) => [c.n, c.fileName, c.pageNumber]), [[1, 'SeniorCitizenCare.pdf', 2], [2, 'FAQ.pdf', 1]]);
  assert.ok(!out.answer.includes('[7]'), 'dangling citation removed');
  assert.deepEqual(extractCitations('no markers', ps), []);
});

test('BR-16 ungrounded answers become the exact fallback sentence', () => {
  const ps = [passage({ id: 'a' })];
  assert.equal(FALLBACK_ANSWER, 'I could not find this information in the available policy documents.');
  for (const raw of ['', 'The plan covers everything.', 'Answer citing a source that does not exist [9].', FALLBACK_ANSWER]) {
    const out = groundAnswer(raw, ps);
    assert.equal(out.answer, FALLBACK_ANSWER, `raw: ${raw}`);
    assert.equal(out.grounded, false);
    assert.deepEqual(out.citations, []);
  }
  assert.equal(groundAnswer('Something [1].', []).answer, FALLBACK_ANSWER, 'no passages → fallback');
});

test('BR-16 prompt forbids outside knowledge and numbers the sources with file and page', () => {
  const msgs = buildMessages({ question: 'Q?', passages: [passage({ id: 'a', file: 'FAQ.pdf', page: 3, text: 'Body' })], context: { role: 'Client', name: 'Asha', policies: [{ policy: 'Senior Citizen Care', status: 'ACTIVE' }] } });
  assert.equal(msgs[0].content, SYSTEM_PROMPT);
  assert.match(SYSTEM_PROMPT, /ONLY using the numbered SOURCES/);
  assert.ok(SYSTEM_PROMPT.includes(FALLBACK_ANSWER));
  assert.match(msgs[1].content, /\[1\] \(FAQ\.pdf \| page 3\)\nBody/);
  assert.match(msgs[1].content, /Senior Citizen Care \(ACTIVE\)/);
});

// ------------------------------------------------------------------ Azure AI Search contract
test('Azure AI Search index schema and OData filters', () => {
  const def = indexDefinition('insurance-knowledge', 1536);
  const f = Object.fromEntries(def.fields.map((x) => [x.name, x]));
  for (const name of ['chunkId', 'documentId', 'fileName', 'text', 'embedding', 'section', 'pageNumber', 'category']) assert.ok(f[name], `field ${name}`);
  assert.equal(f.chunkId.key, true);
  assert.equal(f.embedding.vectorSearchDimensions, 1536, 'text-embedding-3-small dimensions');
  assert.equal(def.vectorSearch.algorithms[0].parameters.metric, 'cosine');
  assert.ok(f.category.filterable && f.planType.filterable && f.documentId.filterable);
  assert.equal(buildFilter({ category: 'FAQ', planTypes: ['SENIOR_CITIZEN', 'TOP_UP'] }), "category eq 'FAQ' and search.in(planType, 'SENIOR_CITIZEN|TOP_UP', '|')");
  assert.equal(buildFilter({ documentId: "x' or 1 eq 1 or '" }), "documentId eq 'x'' or 1 eq 1 or '''", 'OData injection escaped');
  assert.equal(buildFilter({}), undefined);
});

// ------------------------------------------------------------------ End-to-end over the real PDFs
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'docs/knowledge-base/manifest.json'), 'utf8'));
const memoryStorage = () => { const m = new Map(); return { name: 'mem', put: async (k, b) => (m.set(k, b), { url: `mem://${k}` }), get: async (k) => m.get(k), delete: async (k) => m.delete(k) }; };
const providers = { mode: 'local', storage: memoryStorage(), embedder: localEmbedder, index: createJsonIndex(), answerer: localAnswerer };
const settings = { retrieveTopK: 10, answerTopN: 5, minRelevance: 0.35 };
const docs = manifest.map((m, i) => ({ documentId: `doc-${i}`, fileName: m.file, blobName: `doc-${i}/${m.file}`, category: m.category, planType: m.planType }));

test('BR-19 ingestion pipeline indexes all 9 knowledge PDFs (incl. KYC guidelines) with page numbers', async () => {
  for (const d of docs) {
    await providers.storage.put(d.blobName, pdf(d.fileName));
    const r = await ingestDocument(d, providers);
    assert.ok(r.pageCount >= 2 && r.chunkCount >= 2, `${d.fileName}: ${JSON.stringify(r)}`);
  }
  const all = providers.index._all();
  assert.ok(all.every((c) => c.text.length <= 1000 && c.pageNumber >= 1 && c.embedding.length === localEmbedder.dimensions));
  assert.equal(new Set(all.map((c) => c.fileName)).size, 9);
});

const admin = { role: 'Admin', policies: [] };
const ask = (question, context = admin) => answerQuestion({ question, context, filter: {}, providers, settings });

test('BR-17 admin: "Which policies cover maternity?" is answered from the documents with citations', async () => {
  const r = await ask('Which policies cover maternity?');
  assert.equal(r.grounded, true, r.answer);
  assert.match(r.answer, /maternity/i);
  assert.ok(r.citations.some((c) => /FamilyHealthFloater|FAQ|CoverageRules/.test(c.fileName)), JSON.stringify(r.citations));
  assert.ok(r.citations.every((c) => c.pageNumber >= 1), 'page numbers present');
});

test('BR-17 admin: "Show plans covering cancer treatment" cites cancer cover', async () => {
  const r = await ask('Show plans covering cancer treatment');
  assert.equal(r.grounded, true, r.answer);
  assert.match(r.answer, /cancer/i);
});

test('BR-20 customer holding Senior Citizen Care gets their own policy wording first', async () => {
  const client = { role: 'Client', name: 'Asha', policies: [{ policy: 'Senior Citizen Care', planType: 'SENIOR_CITIZEN', status: 'ACTIVE' }] };
  const r = await ask('What is the co-payment on my claims?', client);
  assert.equal(r.grounded, true, r.answer);
  assert.equal(r.citations[0].fileName, 'SeniorCitizenCare.pdf');
  assert.match(r.answer, /20%/);
});

test('BR-16 questions outside the documents get the fallback answer', async () => {
  const r = await ask('What is the capital of France?');
  assert.equal(r.answer, FALLBACK_ANSWER);
  assert.equal(r.grounded, false);
});

test('BR-21 deleting a document removes every one of its vectors', async () => {
  const target = docs.find((d) => d.fileName === 'FAQ.pdf');
  const before = providers.index._all().filter((c) => c.documentId === target.documentId).length;
  assert.ok(before > 0);
  assert.equal(await providers.index.deleteByDocument(target.documentId), before);
  assert.equal(providers.index._all().filter((c) => c.documentId === target.documentId).length, 0);
  await providers.storage.delete(target.blobName);
  assert.equal(await providers.storage.get(target.blobName), undefined, 'blob removed');
});

// ------------------------------------------------------------------ HTTP contract of the upload endpoint
// Everything below happens before MongoDB is touched: spec guard → multer → BR-18 validation.
test('BR-18 upload endpoint: RBAC, multipart parsing, size limit and PDF validation over HTTP', async () => {
  process.env.RAG_MAX_UPLOAD_MB = '1';
  const { default: request } = await import('supertest');
  const { signAccessToken } = await import('@ims/common');
  const { buildApp } = await import('../../services/knowledge-service/src/app.js');
  const app = buildApp();
  const admin = signAccessToken({ _id: '0123456789abcdef01234567', role: 'ADMIN', email: 'a@t.io', name: 'A' });
  const customer = signAccessToken({ _id: '0123456789abcdef01234567', role: 'CUSTOMER', email: 'c@t.io', name: 'C' });
  const post = (token) => request(app).post('/api/v1/admin/documents').set('Authorization', `Bearer ${token}`);

  assert.equal((await request(app).post('/api/v1/admin/documents').attach('file', pdf('FAQ.pdf'), 'FAQ.pdf')).status, 401);
  assert.equal((await post(customer).field('category', 'FAQ').attach('file', pdf('FAQ.pdf'), 'FAQ.pdf')).status, 403, 'customers cannot upload');
  const notPdf = await post(admin).field('category', 'FAQ').attach('file', Buffer.from('MZ\x90 not a pdf'), 'evil.pdf');
  assert.equal(notPdf.status, 422);
  assert.equal(notPdf.body.error.details.rule, 'BR-18');
  assert.equal((await post(admin).field('category', 'FAQ').attach('file', Buffer.from('hello'), 'notes.txt')).status, 422);
  assert.equal((await post(admin).field('category', 'NOPE').attach('file', pdf('FAQ.pdf'), 'FAQ.pdf')).status, 400);
  assert.equal((await post(admin).field('category', 'PLAN_DOCUMENT').attach('file', pdf('FAQ.pdf'), 'FAQ.pdf')).status, 400, 'planType required');
  const big = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(1.2 * 1048576)]);
  assert.equal((await post(admin).field('category', 'FAQ').attach('file', big, 'Big.pdf')).status, 413);
  assert.equal((await post(admin).field('category', 'FAQ')).status, 400, 'file required');
  delete process.env.RAG_MAX_UPLOAD_MB;
});

test('BR-16 assistant endpoint validates questions against the spec', async () => {
  const { default: request } = await import('supertest');
  const { signAccessToken } = await import('@ims/common');
  const { buildApp } = await import('../../services/knowledge-service/src/app.js');
  const token = signAccessToken({ _id: '0123456789abcdef01234567', role: 'CUSTOMER', email: 'c@t.io', name: 'C' });
  const ask = (body) => request(buildApp()).post('/api/v1/assistant/ask').set('Authorization', `Bearer ${token}`).send(body);
  assert.equal((await ask({ question: 'x' })).status, 400, 'too short');
  assert.equal((await ask({ question: 'a'.repeat(1001) })).status, 400, 'too long');
  assert.equal((await ask({ question: 'Is maternity covered?', role: 'ADMIN' })).status, 400, 'no extra fields');
});
