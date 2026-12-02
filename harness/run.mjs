#!/usr/bin/env node
// ============================================================================
// Harness Verification Layer runner.
//   Stage 1 spec-lint          OpenAPI validity + house rules
//   Stage 2 traceability       requirement -> operation -> rule -> test coverage
//   Stage 3 spec-drift         handlers == spec operations; gateway routing == spec
//   Stage 4 context-integrity  AI context packs complete and not stale
//   Stage 5 executable tests   business rules + generated security/contract probes
// Writes harness/reports/harness-report.{json,md}; exit code != 0 blocks merge.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT } from './lib.mjs';
import './tests/setup.mjs';

const STAGES = {
  'spec-lint': () => import('./checks/spec-lint.mjs'),
  traceability: () => import('./checks/traceability.mjs'),
  'spec-drift': () => import('./checks/spec-drift.mjs'),
  'context-integrity': () => import('./checks/context-integrity.mjs'),
};

const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
const selected = (name) => !only || only.includes(name);
const results = [];
let matrix = null;

for (const [name, load] of Object.entries(STAGES)) {
  if (!selected(name)) continue;
  try {
    const res = await (await load()).default();
    if (res.matrix) { matrix = res.matrix; delete res.matrix; }
    results.push(res);
  } catch (err) {
    results.push({ name, passed: 0, failed: 1, failures: [`stage crashed: ${err.stack || err.message}`] });
  }
  const r = results.at(-1);
  console.log(`${r.failed ? '✗' : '✓'} ${name.padEnd(18)} ${r.passed} passed, ${r.failed} failed`);
  for (const f of r.failures) console.log(`    - ${f}`);
}

if (selected('tests')) {
  const testDir = path.join(ROOT, 'harness/tests');
  const files = fs.readdirSync(testDir).filter((f) => f.endsWith('.test.mjs')).map((f) => path.join(testDir, f));
  const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...files], { cwd: ROOT, encoding: 'utf8', env: process.env });
  const out = `${run.stdout}${run.stderr}`;
  const num = (k) => Number(out.match(new RegExp(`^# ${k} (\\d+)`, 'm'))?.[1] || 0);
  const failures = [...out.matchAll(/^not ok \d+ - (.+)$/gm)].map((m) => m[1]);
  const r = { name: 'tests', passed: num('pass'), failed: num('fail') || (run.status ? Math.max(1, failures.length) : 0), failures };
  if (run.status && !failures.length) r.failures.push(out.slice(-3000));
  results.push(r);
  console.log(`${r.failed ? '✗' : '✓'} ${'tests'.padEnd(18)} ${r.passed} passed, ${r.failed} failed`);
  for (const f of r.failures) console.log(`    - ${f}`);
}

const ok = results.every((r) => r.failed === 0);
const reportDir = path.join(ROOT, 'harness/reports');
fs.mkdirSync(reportDir, { recursive: true });
const report = { generatedAt: new Date().toISOString(), verdict: ok ? 'PASS' : 'FAIL', stages: results, traceability: matrix };
fs.writeFileSync(path.join(reportDir, 'harness-report.json'), JSON.stringify(report, null, 2));
const md = [
  `# Harness Verification Report — ${report.verdict}`, '', `Generated: ${report.generatedAt}`, '',
  '| Stage | Passed | Failed |', '|---|---:|---:|',
  ...results.map((r) => `| ${r.name} | ${r.passed} | ${r.failed} |`), '',
  ...(matrix ? ['## Requirement → Operation traceability', '', '| Requirement | Operations |', '|---|---|',
    ...Object.entries(matrix).map(([k, v]) => `| ${k} | ${v.join(', ') || '**NONE**'} |`)] : []),
].join('\n');
fs.writeFileSync(path.join(reportDir, 'harness-report.md'), md);
console.log(`\nHarness verdict: ${report.verdict}  (report: harness/reports/harness-report.md)`);
process.exit(ok ? 0 : 1);
