import { randomInt } from 'node:crypto';

/** BR-04 */
export const isPurchasable = (policy) => policy?.status === 'ACTIVE';

/** BR-07: quote must belong to the caller, be unexpired and refer to an ACTIVE policy. Returns violation or null. */
export function quotePurchaseViolation({ quote, policy, userId, now = new Date() }) {
  if (!quote) return { rule: 'BR-07', message: 'Quote not found' };
  if (!quote.userId || String(quote.userId) !== String(userId)) {
    return { rule: 'BR-07', message: 'Quote does not belong to you. Recalculate the premium while logged in.' };
  }
  if (new Date(quote.expiresAt) <= now) return { rule: 'BR-07', message: 'Quote has expired. Please recalculate the premium.' };
  if (!isPurchasable(policy)) return { rule: 'BR-04', message: 'This policy is no longer available for purchase' };
  return null;
}

/** BR-09: coverage window starts at activation and runs for termYears. */
export function coveragePeriod(termYears, start = new Date()) {
  const startDate = new Date(start);
  const endDate = new Date(startDate);
  endDate.setUTCFullYear(endDate.getUTCFullYear() + termYears);
  endDate.setUTCDate(endDate.getUTCDate() - 1);
  return { startDate, endDate };
}

const PREFIX = { INDIVIDUAL: 'IN', FAMILY_FLOATER: 'FF', SENIOR_CITIZEN: 'SC', CRITICAL_ILLNESS: 'CI', TOP_UP: 'TU' };
/** BR-09: e.g. POL-FF-2026-48213907 */
export function generatePolicyNumber(category, now = new Date()) {
  return `POL-${PREFIX[category] || 'HL'}-${now.getUTCFullYear()}-${String(randomInt(0, 1e8)).padStart(8, '0')}`;
}

export function validatePolicyLimits(p) {
  const errors = [];
  if (p.minSumInsured > p.maxSumInsured) errors.push('minSumInsured must be <= maxSumInsured');
  if (p.minAge > p.maxAge) errors.push('minAge must be <= maxAge');
  return errors;
}
