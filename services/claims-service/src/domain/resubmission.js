// BR-32 fix and resubmit a rejected claim. Pure.
import { claimViolation } from './eligibility.js';

export const MAX_REOPENS = 3;
export const REOPENABLE = Object.freeze(['REJECTED', 'SUBMITTED']); // SUBMITTED: only before the claims team starts the review
export const EDITABLE_FIELDS = Object.freeze(['claimType', 'incidentDate', 'amount', 'description']);

/** Why the customer cannot reopen this claim, or null. */
export function reopenViolation({ claim, userId }) {
  if (!claim || String(claim.userId) !== String(userId)) return { status: 404, message: 'Claim not found' };
  if (claim.status === 'APPROVED') return { status: 409, rule: 'BR-32', message: 'An approved claim cannot be reopened.' };
  if (claim.status === 'UNDER_REVIEW') return { status: 409, rule: 'BR-32', message: 'The claims team is already reviewing this claim. Wait for their decision; if it is rejected you can fix and resubmit it.' };
  if (!REOPENABLE.includes(claim.status)) return { status: 409, rule: 'BR-12', message: `This claim can already be edited (status ${claim.status}).` };
  if ((claim.reopenCount || 0) >= MAX_REOPENS) {
    return { status: 422, rule: 'BR-32', message: `This claim was already reopened ${MAX_REOPENS} times. Please file a new claim or contact support.` };
  }
  return null;
}

/**
 * The patch for reopening: back to DOCUMENTS_PENDING, keep the rejection reason, clear the old assessment and
 * decision, count the reopen and add a timeline entry.
 */
export function reopenPatch(claim, { actorId, now = new Date() } = {}) {
  const count = (claim.reopenCount || 0) + 1;
  return {
    fields: {
      status: 'DOCUMENTS_PENDING',
      reopenCount: count,
      // keep what the AI flagged, so the customer still sees what to fix after the assessment is cleared
      previousIssues: (claim.aiAssessment?.checks || []).filter((c) => c.status === 'FAIL' || c.status === 'WARN').map(({ id, label, status, detail }) => ({ id, label, status, detail })),
      aiAssessment: undefined,
      assessmentCount: 0,
      decidedAt: undefined,
    },
    timelineEntry: {
      status: 'DOCUMENTS_PENDING', at: now, actorId, actorRole: 'CUSTOMER',
      note: (claim.status === 'REJECTED'
        ? `Reopened by the customer to fix and resubmit (${count} of ${MAX_REOPENS}). Previous rejection: ${claim.rejectionReason || 'no reason given'}`
        : `Taken back by the customer to edit before the claims team review (${count} of ${MAX_REOPENS}).`).slice(0, 1000),
    },
  };
}

/**
 * Validate an edit of the claim details. Returns { violation } or { changes, summary } with only the fields that change.
 * BR-10 / BR-11 are checked against the edited values.
 */
export function claimUpdate({ claim, userId, body, purchase, approvedTotal = 0, now = new Date() }) {
  if (!claim || String(claim.userId) !== String(userId)) return { violation: { status: 404, message: 'Claim not found' } };
  if (claim.status !== 'DOCUMENTS_PENDING') {
    return { violation: { status: 409, rule: 'BR-32', message: 'Claim details can only be changed while the claim is waiting for documents. Reopen a rejected claim first.' } };
  }
  const day = (d) => new Date(d).toISOString().slice(0, 10);
  const changes = {};
  for (const k of EDITABLE_FIELDS) {
    if (body[k] === undefined) continue;
    const before = k === 'incidentDate' ? day(claim[k]) : claim[k];
    const after = k === 'incidentDate' ? day(body[k]) : k === 'description' ? String(body[k]).trim() : body[k];
    if (before !== after) changes[k] = after;
  }
  if (!Object.keys(changes).length) return { changes, summary: 'No changes' };
  const v = claimViolation({
    purchase, userId,
    incidentDate: changes.incidentDate ?? claim.incidentDate,
    amount: changes.amount ?? claim.amount,
    approvedTotal, now,
  });
  if (v) return { violation: v.status ? v : { status: 422, ...v } };
  const label = { claimType: 'claim type', incidentDate: 'incident date', amount: 'amount', description: 'description' };
  const summary = Object.keys(changes).map((k) => (k === 'description' ? 'description' : `${label[k]} ${k === 'incidentDate' ? day(claim[k]) : claim[k]} -> ${changes[k]}`)).join(', ');
  return { changes, summary };
}
