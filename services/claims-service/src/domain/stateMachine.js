// BR-12 claim state machine, BR-13 decision data, BR-14 audit timeline. Pure.
export const CLAIM_STATUS = Object.freeze({
  DOCUMENTS_PENDING: 'DOCUMENTS_PENDING', SUBMITTED: 'SUBMITTED', UNDER_REVIEW: 'UNDER_REVIEW', APPROVED: 'APPROVED', REJECTED: 'REJECTED',
});

export const TRANSITIONS = Object.freeze({
  DOCUMENTS_PENDING: ['SUBMITTED'], // only via the customer's AI assessment (BR-24)
  SUBMITTED: ['UNDER_REVIEW', 'REJECTED', 'DOCUMENTS_PENDING'], // back to DOCUMENTS_PENDING only by the customer before review (BR-32)
  UNDER_REVIEW: ['APPROVED', 'REJECTED'],
  APPROVED: [],
  REJECTED: ['DOCUMENTS_PENDING'], // only when the customer reopens the claim to fix and resubmit it (BR-32)
});

export class TransitionError extends Error {
  constructor(rule, message) { super(message); this.rule = rule; }
}

export const canTransition = (from, to) => (TRANSITIONS[from] || []).includes(to);

/**
 * Returns the patch to apply to a claim for a transition, including the new
 * timeline entry. Throws TransitionError on any rule violation.
 */
export function transition(claim, to, { actorId, actorRole, note, approvedAmount, reason, now = new Date() } = {}) {
  if (!canTransition(claim.status, to)) {
    throw new TransitionError('BR-12', `Cannot move claim from ${claim.status} to ${to}`);
  }
  const patch = { status: to };
  if (to === 'APPROVED') {
    if (!(approvedAmount > 0) || approvedAmount > claim.amount) {
      throw new TransitionError('BR-13', `Approved amount must be greater than 0 and at most the claimed amount (${claim.amount})`);
    }
    patch.approvedAmount = approvedAmount;
    patch.decidedAt = now;
  }
  if (to === 'REJECTED') {
    if (!reason || reason.trim().length < 10) throw new TransitionError('BR-13', 'A rejection reason of at least 10 characters is required');
    patch.rejectionReason = reason.trim();
    patch.decidedAt = now;
  }
  patch.timelineEntry = { status: to, at: now, actorId, actorRole, note: note || reason || undefined };
  return patch;
}
