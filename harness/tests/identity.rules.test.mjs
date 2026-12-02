import './setup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { passwordViolations, loginBlockReason, afterFailedLogin, LOCKOUT_THRESHOLD } from '../../services/user-service/src/domain/rules.js';

test('BR-01 password policy rejects weak and accepts strong passwords', () => {
  assert.ok(passwordViolations('short').length > 0);
  assert.ok(passwordViolations('alllowercase1').includes('an upper-case letter'));
  assert.ok(passwordViolations('NoDigitsHere').includes('a digit'));
  assert.deepEqual(passwordViolations('Str0ngPass'), []);
});

test('BR-02 account locks after 5 consecutive failures for 15 minutes', () => {
  const now = new Date('2026-01-01T10:00:00Z');
  let user = { failedLoginAttempts: 0 };
  for (let i = 1; i < LOCKOUT_THRESHOLD; i += 1) {
    user = { ...user, ...afterFailedLogin(user, now) };
    assert.equal(user.failedLoginAttempts, i);
    assert.equal(loginBlockReason(user, now), null);
  }
  user = { ...user, ...afterFailedLogin(user, now) };
  assert.equal(loginBlockReason(user, now).rule, 'BR-02');
  assert.equal(loginBlockReason(user, new Date('2026-01-01T10:16:00Z')), null, 'lock expires');
});

test('BR-03 blocked customers cannot log in', () => {
  assert.equal(loginBlockReason({ status: 'BLOCKED' }).rule, 'BR-03');
  assert.equal(loginBlockReason({ status: 'ACTIVE' }), null);
});
