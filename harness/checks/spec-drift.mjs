// Stage 3 — Spec drift: implementation surface == specified surface.
import { SERVICES, loadSpec, operations, checkResult } from '../lib.mjs';
import { detectDrift } from '@ims/common';
import { resolveService } from '../../gateway/src/routes.js';

export default async function specDrift() {
  const r = checkResult('spec-drift');
  for (const svc of SERVICES) {
    const { handlers } = await import(`../../services/${svc.name}/src/app.js`);
    const spec = loadSpec(svc.spec);
    const d = detectDrift(spec, handlers);
    r.assert(d.missingHandlers.length === 0, `${svc.name}: operations without handler: ${d.missingHandlers.join(', ')}`);
    r.assert(d.undocumentedHandlers.length === 0, `${svc.name}: handlers not in spec: ${d.undocumentedHandlers.join(', ')}`);

    // Gateway must route every public path to the owning service and never expose /internal.
    for (const { path } of operations(spec)) {
      const concrete = path.replace(/\{\w+\}/g, '0123456789abcdef01234567');
      if (path.startsWith('/internal/')) r.assert(resolveService(concrete) === null, `gateway exposes internal path ${path}`);
      else r.assert(resolveService(concrete) === svc.spec, `gateway routes ${path} to ${resolveService(concrete)} instead of ${svc.spec}`);
    }
  }
  return r.done();
}
