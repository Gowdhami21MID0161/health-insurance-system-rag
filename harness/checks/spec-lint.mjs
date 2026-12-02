// Stage 1 — Spec lint: every OpenAPI file is valid and follows house rules.
import SwaggerParser from '@apidevtools/swagger-parser';
import { SERVICES, loadSpec, specPath, operations, securityMode, checkResult } from '../lib.mjs';

export default async function specLint() {
  const r = checkResult('spec-lint');
  const seenIds = new Map();
  for (const svc of SERVICES) {
    try {
      await SwaggerParser.validate(specPath(svc.spec));
      r.assert(true);
    } catch (err) {
      r.assert(false, `${svc.spec}: invalid OpenAPI — ${err.message}`);
      continue;
    }
    const spec = loadSpec(svc.spec);
    for (const { method, path, op } of operations(spec)) {
      const where = `${svc.spec} ${method.toUpperCase()} ${path}`;
      r.assert(Boolean(op.operationId), `${where}: missing operationId`);
      if (op.operationId) {
        r.assert(!seenIds.has(op.operationId), `${where}: operationId "${op.operationId}" duplicates ${seenIds.get(op.operationId)}`);
        seenIds.set(op.operationId, svc.spec);
      }
      r.assert(Array.isArray(op['x-requirements']) && op['x-requirements'].length > 0, `${where}: missing x-requirements (traceability)`);
      r.assert(op.responses && Object.keys(op.responses).length > 0, `${where}: no responses documented`);
      const mode = securityMode(op, spec);
      if (path.startsWith('/internal/')) r.assert(mode === 'internal', `${where}: /internal paths must use internalKey security`);
      else r.assert(mode !== 'internal', `${where}: internalKey security on a public path`);
      if (path.startsWith('/api/v1/admin/')) {
        r.assert(mode === 'bearer' && JSON.stringify(op['x-roles']) === '["ADMIN"]', `${where}: admin paths must require bearer + x-roles [ADMIN]`);
      }
      r.assert(path.startsWith('/api/v1/') || path.startsWith('/internal/'), `${where}: path must be versioned (/api/v1) or /internal`);
      const body = op.requestBody?.content?.['application/json']?.schema;
      if (body && !body.$ref) {
        r.assert(body.additionalProperties === false, `${where}: inline request schema must set additionalProperties: false (mass-assignment protection)`);
      }
    }
    // Referenced request schemas must also be closed
    for (const [name, schema] of Object.entries(spec.components?.schemas || {})) {
      if (/(Request|Input)$/.test(name)) {
        r.assert(schema.additionalProperties === false, `${svc.spec}: schema ${name} must set additionalProperties: false`);
      }
    }
  }
  return r.done();
}
