import './setup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { transition, canTransition, TRANSITIONS, TransitionError } from '../../services/claims-service/src/domain/stateMachine.js';
import { claimViolation, claimNumber } from '../../services/claims-service/src/domain/eligibility.js';

const purchase = { userId: 'u1', status: 'ACTIVE', sumInsured: 500000, startDate: '2026-01-01T00:00:00Z', endDate: '2026-12-31T00:00:00Z' };
const now = new Date('2026-06-15T00:00:00Z');

test('BR-10 claims only on own ACTIVE purchase within coverage', () => {
  const ok = { purchase, userId: 'u1', incidentDate: '2026-06-01', amount: 1000, now };
  assert.equal(claimViolation(ok), null);
  assert.equal(claimViolation({ ...ok, userId: 'u2' }).status, 404);
  assert.equal(claimViolation({ ...ok, purchase: { ...purchase, status: 'PENDING_PAYMENT' } }).rule, 'BR-10');
  assert.equal(claimViolation({ ...ok, incidentDate: '2025-12-31' }).rule, 'BR-10');
  assert.equal(claimViolation({ ...ok, incidentDate: '2026-06-20' }).rule, 'BR-10', 'future incident');
});

test('BR-11 claim amount cannot exceed remaining sum insured', () => {
  const ok = { purchase, userId: 'u1', incidentDate: '2026-06-01', now };
  assert.equal(claimViolation({ ...ok, amount: 500000 }), null);
  assert.equal(claimViolation({ ...ok, amount: 500001 }).rule, 'BR-11');
  assert.equal(claimViolation({ ...ok, amount: 200000, approvedTotal: 400000 }).rule, 'BR-11');
});

test('BR-12 state machine allows only specified transitions', () => {
  const all = Object.keys(TRANSITIONS);
  const allowed = new Set(['DOCUMENTS_PENDING>SUBMITTED', 'SUBMITTED>UNDER_REVIEW', 'SUBMITTED>REJECTED', 'UNDER_REVIEW>APPROVED', 'UNDER_REVIEW>REJECTED']);
  assert.throws(() => transition({ status: 'DOCUMENTS_PENDING', amount: 10 }, 'APPROVED', { approvedAmount: 5 }), (e) => e.rule === 'BR-12', 'admins cannot decide a claim still waiting for documents');
  for (const from of all) for (const to of all) assert.equal(canTransition(from, to), allowed.has(`${from}>${to}`), `${from} -> ${to}`);
  assert.throws(() => transition({ status: 'SUBMITTED', amount: 10 }, 'APPROVED', { approvedAmount: 5 }), (e) => e instanceof TransitionError && e.rule === 'BR-12');
  assert.throws(() => transition({ status: 'APPROVED', amount: 10 }, 'REJECTED', { reason: 'x'.repeat(20) }), (e) => e.rule === 'BR-12');
});

test('BR-13 decision data is mandatory and bounded', () => {
  const claim = { status: 'UNDER_REVIEW', amount: 1000 };
  assert.throws(() => transition(claim, 'APPROVED', { approvedAmount: 1001 }), (e) => e.rule === 'BR-13');
  assert.throws(() => transition(claim, 'APPROVED', { approvedAmount: 0 }), (e) => e.rule === 'BR-13');
  assert.throws(() => transition(claim, 'REJECTED', { reason: 'too short' }), (e) => e.rule === 'BR-13');
  assert.equal(transition(claim, 'APPROVED', { approvedAmount: 800 }).approvedAmount, 800);
});

test('BR-14 every transition produces an audit timeline entry with actor', () => {
  const at = new Date('2026-06-15T10:00:00Z');
  const patch = transition({ status: 'SUBMITTED', amount: 10 }, 'UNDER_REVIEW', { actorId: 'admin1', actorRole: 'ADMIN', note: 'docs ok', now: at });
  assert.deepEqual(patch.timelineEntry, { status: 'UNDER_REVIEW', at, actorId: 'admin1', actorRole: 'ADMIN', note: 'docs ok' });
  assert.match(claimNumber(42, at), /^CLM-2026-000042$/);
});
