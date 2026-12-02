import {
  config, serviceClient, audit, paginate, notify,
  NotFound, RuleViolation, AppError,
} from '@ims/common';
import { Claim, nextSequence } from './models/Claim.js';
import { claimViolation, claimNumber } from './domain/eligibility.js';
import { transition, TransitionError } from './domain/stateMachine.js';

const policies = () => serviceClient(config.services.policy);

async function approvedTotalFor(purchaseId) {
  const [r] = await Claim.aggregate([
    { $match: { purchaseId, status: 'APPROVED' } },
    { $group: { _id: null, total: { $sum: '$approvedAmount' } } },
  ]);
  return r?.total || 0;
}

const STATUS_MESSAGES = {
  UNDER_REVIEW: (c) => `Your claim ${c.claimNumber} is now under review by our claims team.`,
  APPROVED: (c) => `Good news! Claim ${c.claimNumber} has been approved for ${c.approvedAmount}. Settlement will be credited within 7 working days.`,
  REJECTED: (c) => `Claim ${c.claimNumber} was rejected. Reason: ${c.rejectionReason}`,
};

async function applyTransition(req, res, to, extra = {}) {
  const claim = await Claim.findById(req.params.id);
  if (!claim) throw NotFound('Claim not found');
  let patch;
  try {
    patch = transition(claim, to, { actorId: req.user.id, actorRole: req.user.role, note: req.body?.note, ...extra });
  } catch (err) {
    if (err instanceof TransitionError) {
      throw err.rule === 'BR-12' ? new AppError(409, 'INVALID_STATE_TRANSITION', err.message, { rule: err.rule }) : RuleViolation(err.rule, err.message);
    }
    throw err;
  }
  const { timelineEntry, ...fields } = patch;
  Object.assign(claim, fields);
  claim.timeline.push(timelineEntry);
  try {
    await claim.save(); // optimistic concurrency: two admins can't decide the same claim simultaneously
  } catch (err) {
    if (err.name === 'VersionError') throw new AppError(409, 'CONCURRENT_UPDATE', 'Claim was modified by someone else. Reload and retry.');
    throw err;
  }
  audit(`CLAIM_${to}`, { claimId: claim.id, claimNumber: claim.claimNumber });
  notify({ // BR-14
    userId: claim.userId, type: `CLAIM_${to}`, title: `Claim ${claim.claimNumber}: ${to.replace('_', ' ').toLowerCase()}`,
    message: STATUS_MESSAGES[to](claim), metadata: { claimId: claim.id },
  });
  res.json(claim);
}

export const handlers = {
  async submitClaim(req, res) {
    const { purchaseId, claimType, incidentDate, amount, description, documents = [] } = req.body;
    const purchase = await policies().get(`/internal/purchases/${purchaseId}`).catch((e) => {
      if (e.status === 404) return null;
      throw e;
    });
    const approvedTotal = purchase ? await approvedTotalFor(purchase.id) : 0;
    const v = claimViolation({ purchase, userId: req.user.id, incidentDate, amount, approvedTotal });
    if (v?.status === 404) throw NotFound(v.message);
    if (v) throw RuleViolation(v.rule, v.message);

    const now = new Date();
    const claim = await Claim.create({
      claimNumber: claimNumber(await nextSequence(`claim-${now.getUTCFullYear()}`), now),
      userId: req.user.id,
      purchaseId: purchase.id,
      policyNumber: purchase.policyNumber,
      policyName: purchase.policyName,
      claimType, incidentDate, amount, description, documents,
      timeline: [{ status: 'SUBMITTED', at: now, actorId: req.user.id, actorRole: req.user.role, note: 'Claim submitted' }],
    });
    audit('CLAIM_SUBMITTED', { claimId: claim.id, amount });
    notify({
      userId: req.user.id, type: 'CLAIM_SUBMITTED', title: `Claim ${claim.claimNumber} received`,
      message: `We have received your ${claimType.toLowerCase()} claim for ${amount} on policy ${purchase.policyNumber}. Track its status anytime.`,
      metadata: { claimId: claim.id },
    });
    res.status(201).json(claim);
  },

  async listMyClaims(req, res) {
    res.json(await Claim.find({ userId: req.user.id }).sort({ createdAt: -1 }));
  },

  async getMyClaim(req, res) {
    const claim = await Claim.findOne({ _id: req.params.id, userId: req.user.id });
    if (!claim) throw NotFound('Claim not found');
    res.json(claim);
  },

  async adminListClaims(req, res) {
    const filter = req.query.status ? { status: req.query.status } : {};
    res.json(await paginate(Claim, filter, req.query, { sort: { createdAt: 1 } }));
  },

  async adminGetClaim(req, res) {
    const claim = await Claim.findById(req.params.id);
    if (!claim) throw NotFound('Claim not found');
    res.json(claim);
  },

  startClaimReview: (req, res) => applyTransition(req, res, 'UNDER_REVIEW'),
  approveClaim: (req, res) => applyTransition(req, res, 'APPROVED', { approvedAmount: req.body.approvedAmount }),
  rejectClaim: (req, res) => applyTransition(req, res, 'REJECTED', { reason: req.body.reason }),

  async claimReport(req, res) {
    const [byStatus, byType, tat] = await Promise.all([
      Claim.aggregate([{ $group: { _id: '$status', count: { $sum: 1 }, claimed: { $sum: '$amount' }, approved: { $sum: { $ifNull: ['$approvedAmount', 0] } } } }]),
      Claim.aggregate([{ $group: { _id: '$claimType', count: { $sum: 1 } } }, { $sort: { count: -1 } }]),
      Claim.aggregate([
        { $match: { decidedAt: { $exists: true } } },
        { $group: { _id: null, avgMs: { $avg: { $subtract: ['$decidedAt', '$createdAt'] } } } },
      ]),
    ]);
    const s = Object.fromEntries(byStatus.map((x) => [x._id, x]));
    const approved = s.APPROVED?.count || 0;
    const rejected = s.REJECTED?.count || 0;
    res.json({
      byStatus: Object.fromEntries(byStatus.map((x) => [x._id, x.count])),
      totalClaimed: byStatus.reduce((a, x) => a + x.claimed, 0),
      totalApprovedAmount: s.APPROVED?.approved || 0,
      approvalRatePct: approved + rejected ? Math.round((approved / (approved + rejected)) * 1000) / 10 : 0,
      pendingCount: (s.SUBMITTED?.count || 0) + (s.UNDER_REVIEW?.count || 0),
      avgDecisionHours: tat[0] ? Math.round((tat[0].avgMs / 3_600_000) * 10) / 10 : null,
      byType: byType.map((x) => ({ type: x._id, count: x.count })),
    });
  },
};
