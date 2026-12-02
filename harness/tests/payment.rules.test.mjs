import './setup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { luhnValid, maskCard, paymentMethodError, paymentViolation } from '../../services/payment-service/src/domain/rules.js';
import { MockGateway } from '../../services/payment-service/src/domain/gateway.js';
import mongoose from 'mongoose';
import '../../services/payment-service/src/models/Payment.js';

const card = { number: '4111111111111111', expMonth: 12, expYear: 2030, cvv: '123', holderName: 'A B' };

test('BR-08 only the owner can pay a PENDING_PAYMENT purchase', () => {
  const p = { userId: 'u1', status: 'PENDING_PAYMENT', totalPremium: 7080 };
  assert.equal(paymentViolation(p, 'u1'), null);
  assert.equal(paymentViolation(p, 'u2').status, 404);
  assert.equal(paymentViolation({ ...p, status: 'ACTIVE' }, 'u1').rule, 'BR-08');
  assert.equal(paymentViolation({ ...p, totalPremium: 0 }, 'u1').rule, 'BR-08');
});

test('BR-08 payment model enforces idempotency and single successful payment per purchase', () => {
  const indexes = mongoose.model('Payment').schema.indexes().map(([fields, opts]) => ({ fields, opts }));
  assert.ok(indexes.some((i) => i.fields.userId && i.fields.idempotencyKey && i.opts.unique));
  assert.ok(indexes.some((i) => i.fields.purchaseId && i.opts.unique && i.opts.partialFilterExpression?.status === 'SUCCESS'));
});

test('BR-08 no two indexes share a key pattern (MongoDB would reject the partial unique index)', () => {
  const keys = mongoose.model('Payment').schema.indexes().map(([fields]) => JSON.stringify(fields));
  assert.equal(new Set(keys).size, keys.length, `duplicate index key patterns: ${keys}`);
  assert.ok(!mongoose.model('Payment').schema.path('purchaseId').options.index, 'purchaseId must not also have index:true');
});

test('BR-15 card data is minimised to brand + last4; schema has no PAN/CVV field', () => {
  assert.deepEqual(maskCard(card), { cardBrand: 'VISA', cardLast4: '1111' });
  const paths = Object.keys(mongoose.model('Payment').schema.paths);
  for (const forbidden of ['card', 'cardNumber', 'number', 'cvv', 'pan']) assert.ok(!paths.includes(forbidden), `schema must not contain ${forbidden}`);
  assert.equal(mongoose.model('Payment').schema.options.strict, 'throw', 'unknown fields must be rejected, not silently stored');
});

test('card validation and gateway sandbox behaviour', async () => {
  assert.equal(luhnValid('4111111111111111'), true);
  assert.equal(luhnValid('4111111111111112'), false);
  assert.equal(paymentMethodError({ method: 'CARD', card: { ...card, expYear: 2020 } }), 'Card has expired');
  assert.equal(paymentMethodError({ method: 'UPI' }), 'upiId is required for UPI payments');
  assert.equal((await MockGateway.charge({ amount: 100, method: 'CARD', card })).ok, true);
  assert.equal((await MockGateway.charge({ amount: 100, method: 'CARD', card: { ...card, number: '4000000000000002' } })).ok, false);
});
