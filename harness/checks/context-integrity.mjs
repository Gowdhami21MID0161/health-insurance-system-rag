// Stage 4 — Context integrity: the AI context layer is complete and not stale.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SERVICES, checkResult } from '../lib.mjs';

export default async function contextIntegrity() {
  const r = checkResult('context-integrity');
  const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'context/context-manifest.json'), 'utf8'));
  const files = [...manifest.global, ...Object.values(manifest.services).flatMap((s) => [s.contextPack, s.spec, ...s.sources])];
  for (const f of files) r.assert(fs.existsSync(path.join(ROOT, f)), `context-manifest references missing file: ${f}`);
  for (const svc of SERVICES) {
    const entry = manifest.services[svc.name];
    r.assert(Boolean(entry), `context-manifest has no entry for ${svc.name}`);
    if (!entry) continue;
    const pack = fs.readFileSync(path.join(ROOT, entry.contextPack), 'utf8');
    r.assert(pack.includes(`${svc.spec}.openapi.yaml`), `${entry.contextPack} must point at its spec`);
    // Every operation of the service must be described in its context pack, so agents see the full surface.
    const spec = (await import('../lib.mjs')).loadSpec(svc.spec);
    for (const item of Object.values(spec.paths)) {
      for (const op of Object.values(item)) {
        if (op?.operationId) r.assert(pack.includes(op.operationId), `${entry.contextPack} does not mention operation ${op.operationId} (stale context)`);
      }
    }
  }
  r.assert(fs.existsSync(path.join(ROOT, 'CLAUDE.md')), 'Root agent instructions (CLAUDE.md) missing');
  return r.done();
}
