import './setup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calculatePremium, EligibilityError, isQuoteExpired, quoteExpiry, QUOTE_TTL_MINUTES } from '../../services/premium-service/src/domain/engine.js';

const health = {
  status: 'ACTIVE', category: 'INDIVIDUAL', ratePerThousand: 12, minSumInsured: 300000, maxSumInsured: 10000000,
  termOptions: [1, 2, 3], minAge: 18, maxAge: 65, addOns: [{ code: 'OPD', name: 'OPD', loadingPct: 10 }],
};
const base = { age: 30, sumInsured: 500000, termYears: 1, smoker: false, preExistingConditions: false, addOns: [] };

test('BR-05 premium is deterministic and fully itemised', () => {
  const q = calculatePremium(health, base);
  assert.equal(q.basePremium, 6000); // 500000/1000 * 12
  assert.equal(q.ageFactor, 1.0);
  assert.equal(q.annualPremium, 6000);
  assert.equal(q.tax, 1080); // 18% GST
  assert.equal(q.totalPremium, 7080);
  assert.deepEqual(calculatePremium(health, base), q, 'same input => same output');
});

test('BR-05 loadings, add-ons and multi-year discount are applied', () => {
  const q = calculatePremium(health, { ...base, smoker: true, addOns: ['OPD'], termYears: 3 });
  assert.equal(q.riskLoadings[0].amount, 1500); // 25% smoker on 6000
  assert.equal(q.addOnPremium, 600); // 10% of base
  assert.equal(q.annualPremium, 8100);
  assert.equal(q.termDiscountPct, 10);
  assert.equal(q.netPremium, 21870); // 8100 * 3 * 0.9
  assert.ok(calculatePremium(health, { ...base, age: 60 }).totalPremium > calculatePremium(health, base).totalPremium, 'older => costlier');
});

test('BR-06 eligibility limits are enforced', () => {
  for (const bad of [{ age: 70 }, { age: 10 }, { sumInsured: 1000 }, { termYears: 5 }, { addOns: ['NOPE'] }]) {
    assert.throws(() => calculatePremium(health, { ...base, ...bad }), (e) => e instanceof EligibilityError && e.rule === 'BR-06');
  }
  assert.throws(() => calculatePremium({ ...health, status: 'INACTIVE' }, base), (e) => e.rule === 'BR-04');
});

const floater = { ...health, category: 'FAMILY_FLOATER' };

test('BR-05 family floater adds 45% per extra member', () => {
  const one = calculatePremium(floater, { ...base, members: 1 });
  const four = calculatePremium(floater, { ...base, members: 4 });
  assert.equal(four.members, 4);
  assert.equal(four.riskLoadings[0].amount, 8100); // 6000 x 135%
  assert.equal(four.annualPremium, one.annualPremium + 8100);
});

test('BR-06 multiple members only on FAMILY_FLOATER plans, max 6', () => {
  assert.throws(() => calculatePremium(health, { ...base, members: 2 }), (e) => e instanceof EligibilityError && e.rule === 'BR-06');
  assert.throws(() => calculatePremium(floater, { ...base, members: 7 }), (e) => e.rule === 'BR-06');
  assert.doesNotThrow(() => calculatePremium(floater, { ...base, members: 6 }));
});

test('BR-07 quotes expire after 30 minutes', () => {
  const now = new Date('2026-01-01T00:00:00Z');
  const q = { expiresAt: quoteExpiry(now) };
  assert.equal(QUOTE_TTL_MINUTES, 30);
  assert.equal(isQuoteExpired(q, new Date('2026-01-01T00:29:59Z')), false);
  assert.equal(isQuoteExpired(q, new Date('2026-01-01T00:30:00Z')), true);
});
