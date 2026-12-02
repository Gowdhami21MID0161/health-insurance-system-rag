import {
  config, serviceClient, audit, paginate, notify, logger,
  BadRequest, NotFound, RuleViolation, AppError,
} from '@ims/common';
import { Payment } from './models/Payment.js';
import { gateway } from './domain/gateway.js';
import { maskCard, paymentMethodError, paymentViolation } from './domain/rules.js';

const policies = () => serviceClient(config.services.policy);

export const handlers = {
  async makePayment(req, res) {
    const userId = req.user.id;
    const idempotencyKey = req.get('idempotency-key');

    // BR-08: idempotent replay — same key returns the original result, never charges twice.
    const prior = await Payment.findOne({ userId, idempotencyKey });
    if (prior) return res.status(200).json(prior);

    const methodErr = paymentMethodError(req.body);
    if (methodErr) throw BadRequest(methodErr);

    const purchase = await policies().get(`/internal/purchases/${req.body.purchaseId}`).catch((e) => {
      if (e.status === 404) throw NotFound('Purchase not found');
      throw e;
    });
    const violation = paymentViolation(purchase, userId);
    if (violation?.status === 404) throw NotFound(violation.message);
    if (violation) throw RuleViolation(violation.rule, violation.message);

    const { method, card, upiId, bankCode } = req.body;
    let payment;
    try {
      payment = await Payment.create({
        userId, purchaseId: purchase.id, idempotencyKey,
        amount: purchase.totalPremium, // BR-08: authoritative server-side amount
        currency: purchase.currency || 'INR',
        method, upiId, bankCode, gateway: gateway.name,
        ...(method === 'CARD' ? maskCard(card) : {}),
      });
    } catch (err) {
      if (err.code === 11000) return res.status(200).json(await Payment.findOne({ userId, idempotencyKey }));
      throw err;
    }

    const result = await gateway.charge({ amount: payment.amount, currency: payment.currency, method, card, upiId, bankCode });
    payment.gatewayRef = result.ref;
    payment.status = result.ok ? 'SUCCESS' : 'FAILED';
    payment.failureReason = result.ok ? undefined : result.reason;
    try {
      await payment.save();
    } catch (err) {
      if (err.code === 11000) throw new AppError(409, 'CONFLICT', 'This purchase has already been paid');
      throw err;
    }
    audit(result.ok ? 'PAYMENT_SUCCEEDED' : 'PAYMENT_FAILED', { paymentId: payment.id, purchaseId: purchase.id, amount: payment.amount });

    if (result.ok) {
      try {
        await policies().post(`/internal/purchases/${purchase.id}/activate`, { paymentId: payment.id });
      } catch (err) {
        // Money captured but activation failed: flag for reconciliation job / ops, never lose the payment.
        payment.reconciliationRequired = true;
        await payment.save();
        logger.error({ paymentId: payment.id, err: err.message }, 'Activation after payment failed — reconciliation required');
      }
      notify({
        userId, type: 'PAYMENT_SUCCESS', title: 'Payment received',
        message: `We received ${payment.currency} ${payment.amount.toFixed(2)} for ${purchase.policyName}. Ref ${payment.gatewayRef}.`,
        metadata: { paymentId: payment.id, purchaseId: purchase.id },
      });
    } else {
      notify({
        userId, type: 'PAYMENT_FAILED', title: 'Payment failed', channels: ['IN_APP'],
        message: `Your payment for ${purchase.policyName} failed: ${payment.failureReason}. You can retry from My Policies.`,
        metadata: { paymentId: payment.id, purchaseId: purchase.id },
      });
    }
    return res.status(201).json(payment);
  },

  async listMyPayments(req, res) {
    res.json(await Payment.find({ userId: req.user.id }).sort({ createdAt: -1 }));
  },

  async getMyPayment(req, res) {
    const payment = await Payment.findOne({ _id: req.params.id, userId: req.user.id });
    if (!payment) throw NotFound('Payment not found');
    res.json(payment);
  },

  async adminListPayments(req, res) {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.userId) filter.userId = req.query.userId;
    res.json(await paginate(Payment, filter, req.query));
  },

  async paymentReport(req, res) {
    const since = new Date();
    since.setUTCMonth(since.getUTCMonth() - 11, 1);
    since.setUTCHours(0, 0, 0, 0);
    const [byStatus, byMethod, monthly, recon] = await Promise.all([
      Payment.aggregate([{ $group: { _id: '$status', count: { $sum: 1 }, amount: { $sum: '$amount' } } }]),
      Payment.aggregate([{ $match: { status: 'SUCCESS' } }, { $group: { _id: '$method', count: { $sum: 1 }, amount: { $sum: '$amount' } } }]),
      Payment.aggregate([
        { $match: { status: 'SUCCESS', createdAt: { $gte: since } } },
        { $group: { _id: { $dateToString: { format: '%Y-%m', date: '$createdAt' } }, revenue: { $sum: '$amount' }, count: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ]),
      Payment.countDocuments({ reconciliationRequired: true }),
    ]);
    const s = Object.fromEntries(byStatus.map((x) => [x._id, x]));
    const ok = s.SUCCESS?.count || 0;
    const failed = s.FAILED?.count || 0;
    res.json({
      totalRevenue: s.SUCCESS?.amount || 0,
      successfulPayments: ok,
      failedPayments: failed,
      successRatePct: ok + failed ? Math.round((ok / (ok + failed)) * 1000) / 10 : 0,
      byMethod: byMethod.map((x) => ({ method: x._id, count: x.count, amount: x.amount })),
      monthlyRevenue: monthly.map((x) => ({ month: x._id, revenue: x.revenue, count: x.count })),
      reconciliationRequired: recon,
    });
  },
};
