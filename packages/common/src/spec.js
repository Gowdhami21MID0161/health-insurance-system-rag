// ============================================================================
// SDD runtime engine: the OpenAPI spec is the single source of truth.
//  * Routes are mounted FROM the spec (operationId -> handler). A handler with
//    no operation, or an operation with no handler, is "spec drift" and the
//    service refuses to start.
//  * Authentication / authorization is derived from each operation's
//    `security` + `x-roles` extension.
//  * Requests (path, query, headers, body) are validated against the spec's
//    JSON schemas before a handler runs.
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import YAML from 'yaml';
import Ajv from 'ajv';
import addFormats from 'ajv-formats';
import { config } from './config.js';
import { verifyAccessToken, safeEqual } from './auth.js';
import { setContextUser } from './context.js';
import { asyncHandler, BadRequest, Forbidden, Unauthorized, AppError } from './errors.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const METHODS = ['get', 'post', 'put', 'patch', 'delete'];

export function specsDir() {
  return process.env.SPECS_DIR || path.resolve(HERE, '../../../specs/openapi');
}

export function loadSpec(name) {
  const file = path.join(specsDir(), `${name}.openapi.yaml`);
  return YAML.parse(fs.readFileSync(file, 'utf8'));
}

export function listOperations(spec) {
  const ops = [];
  for (const [p, item] of Object.entries(spec.paths || {})) {
    for (const method of METHODS) {
      if (!item[method]) continue;
      ops.push({
        method,
        path: p,
        expressPath: p.replace(/\{(\w+)\}/g, ':$1'),
        operationId: item[method].operationId,
        op: item[method],
        pathItem: item,
      });
    }
  }
  // Static segments before parameterised ones so Express matches the most specific route first.
  return ops.sort((a, b) => (a.path.match(/\{/g) || []).length - (b.path.match(/\{/g) || []).length);
}

/** Resolve an operation's security requirement into an access policy. */
export function accessPolicy(op, spec) {
  const sec = op.security ?? spec.security ?? [];
  if (sec.length === 0) return { mode: 'public' };
  const schemes = sec.flatMap((s) => Object.keys(s));
  if (schemes.includes('internalKey')) return { mode: 'internal' };
  const optional = sec.some((s) => Object.keys(s).length === 0);
  return { mode: optional ? 'optional' : 'bearer', roles: op['x-roles'] || null };
}

export function guard(policy) {
  return (req, res, next) => {
    if (policy.mode === 'public') return next();
    if (policy.mode === 'internal') {
      if (!safeEqual(req.get('x-internal-key'), config.internalKey)) return next(Unauthorized('Invalid service credentials'));
      return next();
    }
    const header = req.get('authorization') || '';
    if (!header) return policy.mode === 'optional' ? next() : next(Unauthorized());
    const [scheme, token] = header.split(' ');
    if (scheme !== 'Bearer' || !token) return next(Unauthorized('Malformed Authorization header'));
    try {
      req.user = verifyAccessToken(token);
    } catch {
      return next(Unauthorized('Invalid or expired token'));
    }
    setContextUser(req.user);
    if (policy.roles && !policy.roles.includes(req.user.role)) return next(Forbidden());
    return next();
  };
}

function rewriteRefs(node) {
  if (Array.isArray(node)) return node.map(rewriteRefs);
  if (node && typeof node === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      out[k] = k === '$ref' && typeof v === 'string' && v.startsWith('#/') ? `spec${v}` : rewriteRefs(v);
    }
    return out;
  }
  return node;
}

function makeAjv(opts) {
  const ajv = new Ajv({ allErrors: true, strict: false, ...opts });
  addFormats(ajv);
  return ajv;
}

export function createValidatorFactory(spec) {
  const components = { components: spec.components || {} };
  const bodyAjv = makeAjv({ coerceTypes: false });
  const paramAjv = makeAjv({ coerceTypes: true, useDefaults: true });
  bodyAjv.addSchema(components, 'spec');
  paramAjv.addSchema(components, 'spec');

  const resolveParam = (p) => (p.$ref ? p.$ref.split('/').reduce((n, k) => (k === '#' ? spec : n[k]), null) : p);

  return function validatorFor(op, pathItem) {
    const params = [...(pathItem.parameters || []), ...(op.parameters || [])].map(resolveParam);
    const group = (where) => {
      const ps = params.filter((p) => p.in === where);
      if (!ps.length) return null;
      return paramAjv.compile(rewriteRefs({
        type: 'object',
        properties: Object.fromEntries(ps.map((p) => [where === 'header' ? p.name.toLowerCase() : p.name, p.schema || {}])),
        required: ps.filter((p) => p.required).map((p) => (where === 'header' ? p.name.toLowerCase() : p.name)),
      }));
    };
    const vPath = group('path');
    const vQuery = group('query');
    const vHeader = group('header');
    const bodySchema = op.requestBody?.content?.['application/json']?.schema;
    const vBody = bodySchema ? bodyAjv.compile(rewriteRefs(bodySchema)) : null;

    return (req, res, next) => {
      const errors = [];
      const run = (validate, data, where) => {
        if (validate && !validate(data)) {
          for (const e of validate.errors) errors.push({ in: where, path: e.instancePath || '/', message: e.message, params: e.params });
        }
      };
      run(vPath, req.params, 'path');
      run(vQuery, req.query, 'query');
      run(vHeader, req.headers, 'header');
      if (vBody) run(vBody, req.body ?? {}, 'body');
      else if (req.body && Object.keys(req.body).length && ['post', 'put', 'patch'].includes(req.method.toLowerCase())) {
        errors.push({ in: 'body', path: '/', message: 'This operation does not accept a request body' });
      }
      if (errors.length) return next(BadRequest('Request does not conform to the API specification', errors));
      return next();
    };
  };
}

export class SpecDriftError extends AppError {
  constructor(details) {
    super(500, 'SPEC_DRIFT', 'Implementation does not match specification', details);
  }
}

/** Compare a handler map with the spec. Used at boot AND by the harness. */
export function detectDrift(spec, handlers) {
  const opIds = listOperations(spec).map((o) => o.operationId);
  return {
    missingHandlers: opIds.filter((id) => typeof handlers[id] !== 'function'),
    undocumentedHandlers: Object.keys(handlers).filter((h) => !opIds.includes(h)),
    operationsWithoutId: listOperations(spec).filter((o) => !o.operationId).map((o) => `${o.method.toUpperCase()} ${o.path}`),
  };
}

export function mountFromSpec(app, spec, handlers) {
  const drift = detectDrift(spec, handlers);
  if (drift.missingHandlers.length || drift.undocumentedHandlers.length || drift.operationsWithoutId.length) {
    throw new SpecDriftError(drift);
  }
  const validatorFor = createValidatorFactory(spec);
  for (const o of listOperations(spec)) {
    app[o.method](o.expressPath, guard(accessPolicy(o.op, spec)), validatorFor(o.op, o.pathItem), asyncHandler(handlers[o.operationId]));
  }
}
