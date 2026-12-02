// Regenerates the AUTO-GENERATED section of each service context pack from its
// OpenAPI spec, so the operation table an agent reads can never drift from the contract.
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, SERVICES, loadSpec, operations, securityMode } from '../harness/lib.mjs';

const START = '<!-- AUTO-GENERATED:operations START (npm run context:sync) -->';
const END = '<!-- AUTO-GENERATED:operations END -->';

for (const svc of SERVICES) {
  const spec = loadSpec(svc.spec);
  const rows = operations(spec).map(({ method, path: p, op }) => {
    const mode = securityMode(op, spec);
    const access = mode === 'bearer' ? (op['x-roles'] || ['any user']).join(', ') : mode;
    return `| \`${op.operationId}\` | \`${method.toUpperCase()} ${p}\` | ${access} | ${(op['x-requirements'] || []).join(', ')} | ${(op['x-business-rules'] || []).join(', ') || '—'} |`;
  });
  const block = [START, '', `Spec: \`specs/openapi/${svc.spec}.openapi.yaml\` (v${spec.info.version})`, '',
    '| operationId | Endpoint | Access | Requirements | Rules |', '|---|---|---|---|---|', ...rows, '', END].join('\n');
  const file = path.join(ROOT, 'context/services', `${svc.name}.context.md`);
  const text = fs.readFileSync(file, 'utf8');
  // Plain string slicing (the markers contain regex metacharacters such as parentheses).
  const a = text.indexOf(START);
  const b = text.indexOf(END);
  const next = a >= 0 && b > a
    ? text.slice(0, a) + block + text.slice(b + END.length)
    : `${text.trimEnd()}\n\n## Operations\n\n${block}\n`;
  fs.writeFileSync(file, next);
  console.log(`synced ${path.relative(ROOT, file)} (${rows.length} operations)`);
}
