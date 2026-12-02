// BR-10 claim eligibility, BR-11 claim limit. Pure.
const day = (d) => new Date(new Date(d).toISOString().slice(0, 10));

export function claimViolation({ purchase, userId, incidentDate, amount, approvedTotal = 0, now = new Date() }) {
  if (!purchase || String(purchase.userId) !== String(userId)) return { status: 404, message: 'Policy purchase not found' };
  if (purchase.status !== 'ACTIVE') return { rule: 'BR-10', message: 'Claims can only be raised on an active policy' };
  const incident = day(incidentDate);
  if (incident > day(now)) return { rule: 'BR-10', message: 'Incident date cannot be in the future' };
  if (incident < day(purchase.startDate) || incident > day(purchase.endDate)) {
    return { rule: 'BR-10', message: 'Incident date is outside the policy coverage period' };
  }
  const remaining = purchase.sumInsured - approvedTotal;
  if (amount > remaining) {
    return { rule: 'BR-11', message: `Claim amount exceeds remaining sum insured (${remaining})` };
  }
  return null;
}

export function claimNumber(seq, now = new Date()) {
  return `CLM-${now.getUTCFullYear()}-${String(seq).padStart(6, '0')}`;
}
