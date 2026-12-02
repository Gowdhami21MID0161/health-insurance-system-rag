import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SERVICES = [
  { name: 'user-service', spec: 'user' },
  { name: 'policy-service', spec: 'policy' },
  { name: 'premium-service', spec: 'premium' },
  { name: 'payment-service', spec: 'payment' },
  { name: 'claims-service', spec: 'claims' },
  { name: 'notification-service', spec: 'notification' },
  { name: 'knowledge-service', spec: 'knowledge' },
];
export const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

export const readYaml = (rel) => YAML.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
export const specPath = (s) => path.join(ROOT, 'specs/openapi', `${s}.openapi.yaml`);
export const loadSpec = (s) => readYaml(`specs/openapi/${s}.openapi.yaml`);

export function operations(spec) {
  const out = [];
  for (const [p, item] of Object.entries(spec.paths)) {
    for (const m of METHODS) if (item[m]) out.push({ method: m, path: p, op: item[m], pathItem: item });
  }
  return out;
}

export function securityMode(op, spec) {
  const sec = op.security ?? spec.security ?? [];
  if (!sec.length) return 'public';
  if (sec.some((s) => 'internalKey' in s)) return 'internal';
  return sec.some((s) => Object.keys(s).length === 0) ? 'optional' : 'bearer';
}

export function walk(dir, filter = () => true) {
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory() && e.name !== 'node_modules') out.push(...walk(full, filter));
    else if (e.isFile() && filter(full)) out.push(full);
  }
  return out;
}

/** Tiny result collector shared by checks. */
export function checkResult(name) {
  const failures = [];
  let passed = 0;
  return {
    name,
    assert(cond, message) { if (cond) passed += 1; else failures.push(message); },
    done() { return { name, passed, failed: failures.length, failures }; },
  };
}
