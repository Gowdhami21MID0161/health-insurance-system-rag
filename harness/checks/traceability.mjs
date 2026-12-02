// Stage 2 — Traceability: requirements <-> operations <-> business rules <-> tests.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SERVICES, readYaml, loadSpec, operations, walk, checkResult } from '../lib.mjs';

export default async function traceability() {
  const r = checkResult('traceability');
  const allReqs = readYaml('specs/requirements/requirements.yaml').requirements;
  const reqs = allReqs.map((x) => x.id);
  const crossCutting = allReqs.filter((x) => x.crossCutting).map((x) => x.id);
  const rules = readYaml('specs/requirements/business-rules.yaml').rules.map((x) => x.id);
  const reqToOps = Object.fromEntries(reqs.map((id) => [id, []]));
  const rulesInSpecs = new Set();

  for (const svc of SERVICES) {
    for (const { op } of operations(loadSpec(svc.spec))) {
      for (const id of op['x-requirements'] || []) {
        r.assert(id in reqToOps, `${op.operationId}: references unknown requirement ${id}`);
        reqToOps[id]?.push(op.operationId);
      }
      for (const br of op['x-business-rules'] || []) {
        r.assert(rules.includes(br), `${op.operationId}: references unknown business rule ${br}`);
        rulesInSpecs.add(br);
      }
    }
  }
  for (const [id, ops] of Object.entries(reqToOps)) {
    if (!crossCutting.includes(id)) r.assert(ops.length > 0, `Requirement ${id} is not implemented by any operation`);
  }
  for (const br of rules) r.assert(rulesInSpecs.has(br), `Business rule ${br} is not attached to any operation (x-business-rules)`);

  // Every business rule must be exercised by at least one harness test.
  const testText = walk(path.join(ROOT, 'harness/tests'), (f) => f.endsWith('.test.mjs')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
  for (const br of rules) r.assert(new RegExp(`\\b${br}\\b`).test(testText), `Business rule ${br} has no harness test referencing it`);
  for (const nfr of crossCutting) {
    const verified = new RegExp(`\\b${nfr}\\b`).test(testText);
    r.assert(verified, `Cross-cutting requirement ${nfr} has no harness test referencing it`);
    if (verified && reqToOps[nfr].length === 0) reqToOps[nfr].push('(cross-cutting: harness tests)');
  }

  return { ...r.done(), matrix: reqToOps };
}
