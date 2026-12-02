import './setup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPurchasable, quotePurchaseViolation, coveragePeriod, generatePolicyNumber } from '../../services/policy-service/src/domain/rules.js';

const now = new Date('2026-06-01T00:00:00Z');
const quote = { userId: 'u1', expiresAt: new Date('2026-06-01T00:20:00Z') };

test('BR-04 only ACTIVE policies are purchasable', () => {
  assert.equal(isPurchasable({ status: 'ACTIVE' }), true);
  assert.equal(isPurchasable({ status: 'INACTIVE' }), false);
  assert.equal(quotePurchaseViolation({ quote, policy: { status: 'RETIRED' }, userId: 'u1', now }).rule, 'BR-04');
});

test('BR-07 quote must be owned and unexpired', () => {
  const policy = { status: 'ACTIVE' };
  assert.equal(quotePurchaseViolation({ quote, policy, userId: 'u1', now }), null);
  assert.equal(quotePurchaseViolation({ quote, policy, userId: 'someone-else', now }).rule, 'BR-07');
  assert.equal(quotePurchaseViolation({ quote: { ...quote, userId: undefined }, policy, userId: 'u1', now }).rule, 'BR-07');
  assert.equal(quotePurchaseViolation({ quote, policy, userId: 'u1', now: new Date('2026-06-01T00:31:00Z') }).rule, 'BR-07');
});

test('BR-09 coverage period and policy number format', () => {
  const { startDate, endDate } = coveragePeriod(3, new Date('2026-06-01T00:00:00Z'));
  assert.equal(startDate.toISOString().slice(0, 10), '2026-06-01');
  assert.equal(endDate.toISOString().slice(0, 10), '2029-05-31');
  assert.match(generatePolicyNumber('FAMILY_FLOATER', now), /^POL-FF-2026-\d{8}$/);
  assert.match(generatePolicyNumber('INDIVIDUAL', now), /^POL-IN-2026-\d{8}$/);
});
