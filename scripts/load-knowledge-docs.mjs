#!/usr/bin/env node
// Uploads the sample knowledge-base PDFs through the real admin API (gateway → knowledge-service),
// exactly like an admin using the portal, then waits until they are indexed.
//   npm run knowledge:load            (system must be running: npm start)
// Env: API_URL (default http://localhost:8080), ADMIN_EMAIL, ADMIN_PASSWORD
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, 'docs', 'knowledge-base');
const API = (process.env.API_URL || 'http://localhost:8080').replace(/\/$/, '');
const email = process.env.ADMIN_EMAIL || 'admin@ims.local';
const password = process.env.ADMIN_PASSWORD || 'Admin@12345';

async function call(p, opts = {}) {
  const res = await fetch(`${API}/api/v1${p}`, opts);
  const body = res.status === 204 ? null : await res.json().catch(() => null);
  return { status: res.status, body };
}

const login = await call('/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })
  .catch((e) => { console.error(`Cannot reach ${API}. Start the system first (npm start).\n${e.message}`); process.exit(1); });
if (login.status !== 200) { console.error('Admin login failed:', login.body?.error?.message); process.exit(1); }
const auth = { authorization: `Bearer ${login.body.accessToken}` };

const manifest = JSON.parse(fs.readFileSync(path.join(DIR, 'manifest.json'), 'utf8'));
for (const m of manifest) {
  const form = new FormData();
  form.append('file', new Blob([fs.readFileSync(path.join(DIR, m.file))], { type: 'application/pdf' }), m.file);
  form.append('category', m.category);
  if (m.planType) form.append('planType', m.planType);
  const r = await call('/admin/documents', { method: 'POST', headers: auth, body: form });
  if (r.status === 202) console.log(`uploaded  ${m.file}  (${m.category}${m.planType ? `, ${m.planType}` : ''})`);
  else if (r.status === 409) console.log(`skipped   ${m.file}  (${r.body.error.message})`);
  else { console.error(`FAILED    ${m.file}  ${r.status} ${r.body?.error?.message}`); process.exitCode = 1; }
}

process.stdout.write('waiting for ingestion');
for (let i = 0; i < 120; i += 1) {
  const { body } = await call('/admin/documents?limit=100', { headers: auth });
  const pending = body.items.filter((d) => ['UPLOADED', 'PROCESSING'].includes(d.status));
  if (!pending.length) {
    console.log('\n');
    for (const d of body.items) console.log(`${d.status.padEnd(8)} ${d.fileName.padEnd(28)} pages=${d.pageCount ?? '-'} chunks=${d.chunkCount ?? '-'}${d.error ? `  error: ${d.error}` : ''}`);
    break;
  }
  process.stdout.write('.');
  await new Promise((r) => setTimeout(r, 1500));
}
