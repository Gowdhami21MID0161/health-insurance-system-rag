#!/usr/bin/env node
// ============================================================================
// One-command local launcher (no Docker). Works on Windows, macOS and Linux.
//
//   npm start
//
// 1. Installs dependencies if missing (backend workspaces + frontend).
// 2. Ensures MongoDB:
//      - uses MONGO_BASE_URL if you set one (e.g. MongoDB Atlas), else
//      - uses a MongoDB already running on localhost:27017, else
//      - downloads and starts a private MongoDB (one-time download) whose
//        data is kept in ./.data/mongo between runs.
// 3. Starts the 6 microservices + API gateway, waits until all are healthy.
// 4. Starts the website (Vite) on http://localhost:5173.
// Ctrl+C stops everything.
// ============================================================================
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWin = process.platform === 'win32';
const children = [];
let mongod = null;
let shuttingDown = false;

const C = { reset: '\x1b[0m', dim: '\x1b[2m', red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m', cyan: '\x1b[36m', bold: '\x1b[1m' };
const COLORS = ['\x1b[34m', '\x1b[35m', '\x1b[36m', '\x1b[33m', '\x1b[32m', '\x1b[94m', '\x1b[95m', '\x1b[96m'];
const say = (msg) => console.log(`${C.bold}${C.cyan}[ims]${C.reset} ${msg}`);
const fail = (msg) => { console.error(`\n${C.red}${C.bold}[ims] ${msg}${C.reset}\n`); shutdown(1); };

const SERVICES = [
  { name: 'user', entry: 'services/user-service/src/index.js', port: 4001 },
  { name: 'policy', entry: 'services/policy-service/src/index.js', port: 4002 },
  { name: 'premium', entry: 'services/premium-service/src/index.js', port: 4003 },
  { name: 'payment', entry: 'services/payment-service/src/index.js', port: 4004 },
  { name: 'claims', entry: 'services/claims-service/src/index.js', port: 4005 },
  { name: 'notification', entry: 'services/notification-service/src/index.js', port: 4006 },
  { name: 'knowledge', entry: 'services/knowledge-service/src/index.js', port: 4007 },
  { name: 'gateway', entry: 'gateway/src/index.js', port: 8080 },
];

// ---------------------------------------------------------------- helpers
function loadDotEnv() {
  const file = path.join(ROOT, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  // Local runs are development runs unless explicitly forced.
  if (process.env.IMS_FORCE_PRODUCTION !== 'true') process.env.NODE_ENV = 'development';
}

function npmInstall(cwd, label) {
  say(`Installing ${label} dependencies (first run only, takes a minute)…`);
  const r = spawnSync(isWin ? 'npm.cmd' : 'npm', ['install', '--no-audit', '--no-fund'], { cwd, stdio: 'inherit', shell: isWin });
  if (r.status !== 0) fail(`npm install failed in ${cwd}. Check your internet connection and try again.`);
}

function portOpen(port, host = '127.0.0.1', timeout = 800) {
  return new Promise((resolve) => {
    const s = net.connect({ port, host });
    const done = (ok) => { s.destroy(); resolve(ok); };
    s.setTimeout(timeout, () => done(false));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

/** Pretty-print pino JSON log lines: "[policy] INFO  MongoDB connected". */
function pipeLogs(child, name, color) {
  const tag = `${color}[${name.padEnd(12)}]${C.reset}`;
  for (const stream of [child.stdout, child.stderr]) {
    readline.createInterface({ input: stream }).on('line', (line) => {
      let out = line;
      try {
        const j = JSON.parse(line);
        const lvl = j.level >= 50 ? `${C.red}ERROR${C.reset}` : j.level >= 40 ? `${C.yellow}WARN ${C.reset}` : `${C.dim}INFO ${C.reset}`;
        const extra = j.msg === 'request' ? `${j.method} ${j.path} → ${j.status} (${j.ms}ms)` : [j.err?.message || j.err, j.port && `port ${j.port}`].filter(Boolean).join(' ');
        out = `${lvl} ${j.msg === 'request' ? '' : j.msg} ${C.dim}${extra || ''}${C.reset}`;
      } catch { /* plain text line */ }
      console.log(`${tag} ${out}`);
    });
  }
}

function startProcess(name, args, opts, color) {
  const child = spawn(process.execPath, args, { cwd: ROOT, env: process.env, ...opts, stdio: ['ignore', 'pipe', 'pipe'] });
  pipeLogs(child, name, color);
  child.on('exit', (code) => {
    if (!shuttingDown) console.log(`${C.red}[ims] ${name} stopped (exit code ${code}). Scroll up for its error.${C.reset}`);
  });
  children.push(child);
  return child;
}

// ---------------------------------------------------------------- steps
async function ensureMongo() {
  if (process.env.MONGO_BASE_URL || process.env.MONGO_URI) {
    say(`Using MongoDB from MONGO_BASE_URL/MONGO_URI in .env`);
    return;
  }
  if (await portOpen(27017)) {
    say(`Found MongoDB already running on localhost:27017 ${C.green}✓${C.reset}`);
    return;
  }
  say('No MongoDB on localhost:27017 — starting a private MongoDB for this project.');
  say(`${C.yellow}First run downloads MongoDB once (a few hundred MB). Please wait…${C.reset}`);
  let MongoMemoryServer;
  try {
    ({ MongoMemoryServer } = await import('mongodb-memory-server-core'));
  } catch {
    fail('mongodb-memory-server-core is not installed. Run "npm install" in the project folder and try again.');
  }
  const dbPath = path.join(ROOT, '.data', 'mongo');
  fs.mkdirSync(dbPath, { recursive: true });
  try {
    mongod = await MongoMemoryServer.create({
      instance: { port: 27017, ip: '127.0.0.1', dbPath, storageEngine: 'wiredTiger' },
      binary: { downloadDir: path.join(ROOT, '.data', 'mongodb-binaries') },
    });
  } catch (err) {
    fail([
      `Could not start the private MongoDB: ${err.message}`,
      '',
      'Fix it with ONE of these, then run "npm start" again:',
      '  A) Install MongoDB Community Server (tick "Install as a Service"):',
      '     https://www.mongodb.com/try/download/community',
      '  B) Use a free MongoDB Atlas cluster: put this line in a file named .env',
      '     MONGO_BASE_URL=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority',
    ].join('\n'));
  }
  say(`Private MongoDB running on localhost:27017 (data in .data/mongo) ${C.green}✓${C.reset}`);
}

async function waitForHealthy(timeoutMs = 120_000) {
  const start = Date.now();
  let last = '';
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch('http://localhost:8080/health/services', { signal: AbortSignal.timeout(3000) });
      const body = await r.json();
      if (r.ok) return true;
      const down = Object.entries(body).filter(([, s]) => s !== 'UP').map(([n]) => n).join(', ');
      if (down !== last) { say(`Waiting for: ${down}`); last = down; }
    } catch { /* gateway not up yet */ }
    await new Promise((r) => setTimeout(r, 2000));
  }
  return false;
}

async function main() {
  const [major] = process.versions.node.split('.').map(Number);
  if (major < 20) fail(`Node.js 20 or newer is required (you have ${process.versions.node}). Download it from https://nodejs.org`);
  loadDotEnv();

  if (!fs.existsSync(path.join(ROOT, 'node_modules', 'express'))) npmInstall(ROOT, 'backend');
  if (!fs.existsSync(path.join(ROOT, 'frontend', 'node_modules', 'vite'))) npmInstall(path.join(ROOT, 'frontend'), 'frontend');

  const busy = [];
  for (const s of [...SERVICES, { name: 'website', port: 5173 }]) if (await portOpen(s.port)) busy.push(`${s.name} (${s.port})`);
  if (busy.length) fail(`These ports are already in use: ${busy.join(', ')}.\nClose the other windows running this project (or the program using them) and try again.`);

  await ensureMongo();

  say('Starting microservices…');
  SERVICES.forEach((s, i) => startProcess(s.name, [s.entry], { env: { ...process.env, PORT: String(s.port) } }, COLORS[i]));

  if (!(await waitForHealthy())) {
    console.log(`${C.yellow}[ims] Some services are not healthy yet — check the messages above. Continuing anyway.${C.reset}`);
  } else {
    say(`All 7 services + gateway are healthy ${C.green}✓${C.reset}`);
  }

  startProcess('website', [path.join(ROOT, 'frontend', 'node_modules', 'vite', 'bin', 'vite.js'), '--port', '5173', '--strictPort'], { cwd: path.join(ROOT, 'frontend') }, COLORS[7]);
  setTimeout(() => {
    console.log(`
${C.green}${C.bold}  ✅ SecureLife Health Insurance is running${C.reset}

     Customer site : ${C.bold}http://localhost:5173${C.reset}
     Admin portal  : ${C.bold}http://localhost:5173/admin/login${C.reset}
                     ${process.env.ADMIN_EMAIL || 'admin@ims.local'} / ${process.env.ADMIN_PASSWORD ? '(password from .env)' : 'Admin@12345'}
     API health    : http://localhost:8080/health/services
     Assistant     : http://localhost:5173/assistant  ·  Admin → Knowledge Base
                     Load sample PDFs: npm run knowledge:load  (in another window)

     Test card: 4111 1111 1111 1111 (any future date, any CVV)
     Press ${C.bold}Ctrl+C${C.reset} to stop everything.
`);
  }, 2500);
}

async function shutdown(code = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  say('Stopping…');
  for (const c of children) { try { c.kill(); } catch { /* already gone */ } }
  if (mongod) { try { await mongod.stop({ doCleanup: false }); } catch { /* ignore */ } }
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));
main().catch((err) => fail(err.stack || err.message));
