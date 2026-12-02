// Contract + security verification, generated FROM the specs:
// every operation is probed in-process (no DB needed — guards run first).
import './setup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import request from 'supertest';
import { signAccessToken } from '@ims/common';
import { SERVICES, loadSpec, operations, securityMode } from '../lib.mjs';
import { buildGateway } from '../../gateway/src/app.js';

const OID = '0123456789abcdef01234567';
const tokens = {
  CUSTOMER: signAccessToken({ _id: OID, role: 'CUSTOMER', email: 'c@test.io', name: 'C' }),
  ADMIN: signAccessToken({ _id: OID, role: 'ADMIN', email: 'a@test.io', name: 'A' }),
};
const concrete = (p) => p.replace(/\{\w+\}/g, OID);

for (const svc of SERVICES) {
  const { buildApp } = await import(`../../services/${svc.name}/src/app.js`);
  const app = buildApp();
  const spec = loadSpec(svc.spec);

  for (const { method, path, op } of operations(spec)) {
    const mode = securityMode(op, spec);
    const url = concrete(path);

    if (mode === 'bearer') {
      test(`NFR-01 ${svc.spec}.${op.operationId}: 401 without token`, async () => {
        const res = await request(app)[method](url).send({});
        assert.equal(res.status, 401);
        assert.equal(res.body.error.code, 'UNAUTHORIZED');
        assert.ok(res.body.error.correlationId, 'NFR-03 correlation id on error');
      });
      test(`NFR-01 ${svc.spec}.${op.operationId}: 401 with forged token`, async () => {
        const forged = `${tokens.ADMIN.slice(0, -4)}AAAA`;
        const res = await request(app)[method](url).set('Authorization', `Bearer ${forged}`).send({});
        assert.equal(res.status, 401);
      });
    }
    const roles = op['x-roles'];
    if (roles) {
      for (const role of Object.keys(tokens).filter((r) => !roles.includes(r))) {
        test(`NFR-01 ${svc.spec}.${op.operationId}: 403 for ${role}`, async () => {
          const res = await request(app)[method](url).set('Authorization', `Bearer ${tokens[role]}`).send({});
          assert.equal(res.status, 403);
        });
      }
    }
    if (mode === 'internal') {
      test(`NFR-02 ${svc.spec}.${op.operationId}: internal op rejects user tokens and wrong keys`, async () => {
        const a = await request(app)[method](url).set('Authorization', `Bearer ${tokens.ADMIN}`).send({});
        const b = await request(app)[method](url).set('x-internal-key', 'wrong-key-wrong-key').send({});
        assert.equal(a.status, 401);
        assert.equal(b.status, 401);
      });
    }
    const hasBody = Boolean(op.requestBody?.content?.['application/json']);
    if (hasBody && mode !== 'internal') {
      test(`contract ${svc.spec}.${op.operationId}: rejects undeclared fields (mass assignment)`, async () => {
        const role = roles?.[0] || 'CUSTOMER';
        const res = await request(app)[method](url).set('Authorization', `Bearer ${tokens[role]}`)
          .set('Idempotency-Key', 'harness-idempotency-key-1').send({ __injected: true, role: 'ADMIN' });
        assert.equal(res.status, 400);
        assert.equal(res.body.error.code, 'BAD_REQUEST');
      });
    }
  }

  test(`contract ${svc.spec}: undocumented routes return 404`, async () => {
    const res = await request(app).get('/api/v1/__not_in_spec__');
    assert.equal(res.status, 404);
  });
  test(`contract ${svc.spec}: security headers set (helmet)`, async () => {
    const res = await request(app).get('/health');
    assert.equal(res.status, 200);
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-powered-by'], undefined);
  });
}

test('contract: register validates body against spec (BR-01 shape)', async () => {
  const { buildApp } = await import('../../services/user-service/src/app.js');
  const res = await request(buildApp()).post('/api/v1/auth/register').send({ email: 'not-an-email', password: 'x' });
  assert.equal(res.status, 400);
  assert.ok(res.body.error.details.length >= 3);
});

test('security: NoSQL operator injection payload is rejected', async () => {
  const { buildApp } = await import('../../services/user-service/src/app.js');
  const res = await request(buildApp()).post('/api/v1/auth/login').send({ email: { $gt: '' }, password: { $gt: '' } });
  assert.equal(res.status, 400);
});

test('NFR-02 gateway never routes /internal and strips spoofed headers path', async () => {
  const gw = buildGateway();
  const res = await request(gw).get(`/internal/users/${OID}`).set('x-internal-key', process.env.INTERNAL_API_KEY);
  assert.equal(res.status, 404);
});

test('NFR-03 correlation id is propagated (echoed) by services', async () => {
  const { buildApp } = await import('../../services/claims-service/src/app.js');
  const res = await request(buildApp()).get('/health').set('x-correlation-id', 'trace-abc-12345');
  assert.equal(res.headers['x-correlation-id'], 'trace-abc-12345');
});
