// Pure domain rules for identity (no I/O) — verified by the harness.
export const LOCKOUT_THRESHOLD = 5;
export const LOCKOUT_MINUTES = 15;

/** BR-01: password policy. Returns list of violations (empty = valid). */
export function passwordViolations(password) {
  const v = [];
  if (typeof password !== 'string' || password.length < 8) v.push('at least 8 characters');
  if (password && password.length > 72) v.push('at most 72 characters');
  if (!/[A-Z]/.test(password || '')) v.push('an upper-case letter');
  if (!/[a-z]/.test(password || '')) v.push('a lower-case letter');
  if (!/[0-9]/.test(password || '')) v.push('a digit');
  return v;
}

/** BR-02 / BR-03: can this account log in right now? */
export function loginBlockReason(user, now = new Date()) {
  if (user.status === 'BLOCKED') return { rule: 'BR-03', status: 403, message: 'Account is blocked. Contact support.' };
  if (user.lockUntil && new Date(user.lockUntil) > now) {
    return { rule: 'BR-02', status: 423, message: 'Account temporarily locked due to failed login attempts. Try again later.' };
  }
  return null;
}

/** BR-02: state after a failed attempt. */
export function afterFailedLogin(user, now = new Date()) {
  const attempts = (user.failedLoginAttempts || 0) + 1;
  if (attempts >= LOCKOUT_THRESHOLD) {
    return { failedLoginAttempts: 0, lockUntil: new Date(now.getTime() + LOCKOUT_MINUTES * 60_000) };
  }
  return { failedLoginAttempts: attempts, lockUntil: user.lockUntil ?? null };
}

export function ageOn(dateOfBirth, now = new Date()) {
  const dob = new Date(dateOfBirth);
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const m = now.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < dob.getUTCDate())) age -= 1;
  return age;
}
