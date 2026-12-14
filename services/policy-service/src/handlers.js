import {
  config, serviceClient, audit, paginate, escapeRegex, notify,
  NotFound, BadRequest, RuleViolation, Conflict,
} from '@ims/common';
import { Policy } from './models/Policy.js';
import { Purchase } from './models/Purchase.js';
import { quotePurchaseViolation, coveragePeriod, generatePolicyNumber, validatePolicyLimits } from './domain/rules.js';

const premium = () => serviceClient(config.services.premium);
const CATALOG_FIELDS = '-createdBy -updatedBy';

export const handlers = {
  async listPolicies(req, res) {
    const filter = { status: 'ACTIVE' };
    if (req.query.category) filter.category = req.query.category;
    if (req.query.search) {
      const rx = new RegExp(escapeRegex(req.query.search), 'i');
      filter.$or = [{ name: rx }, { description: rx }];
    }
    res.json(await paginate(Policy, filter, req.query, { sort: { category: 1, name: 1 }, projection: CATALOG_FIELDS }));
  },

  async getPolicy(req, res) {
    const policy = await Policy.findOne({ _id: req.params.id, status: 'ACTIVE' }, CATALOG_FIELDS);
    if (!policy) throw NotFound('Policy not found');
    res.json(policy);
  },

  async adminListPolicies(req, res) {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.category) filter.category = req.query.category;
    res.json(await paginate(Policy, filter, req.query));
  },

  async createPolicy(req, res) {
    const errors = validatePolicyLimits(req.body);
    if (errors.length) throw BadRequest('Invalid policy limits', errors);
    const policy = await Policy.create({ ...req.body, createdBy: req.user.id });
    audit('POLICY_CREATED', { policyId: policy.id, code: policy.code });
    res.status(201).json(policy);
  },

  async updatePolicy(req, res) {
    const errors = validatePolicyLimits(req.body);
    if (errors.length) throw BadRequest('Invalid policy limits', errors);
    const existing = await Policy.findById(req.params.id);
    if (!existing) throw NotFound('Policy not found');
    if (existing.status === 'RETIRED') throw Conflict('Retired policies cannot be modified');
    Object.assign(existing, req.body, { updatedBy: req.user.id });
    await existing.save();
    audit('POLICY_UPDATED', { policyId: existing.id });
    res.json(existing);
  },

  async retirePolicy(req, res) {
    const policy = await Policy.findByIdAndUpdate(req.params.id, { status: 'RETIRED', updatedBy: req.user.id }, { new: true });
    if (!policy) throw NotFound('Policy not found');
    audit('POLICY_RETIRED', { policyId: policy.id });
    res.json(policy);
  },

  async createPurchase(req, res) {
    const quote = await premium().get(`/internal/quotes/${req.body.quoteId}`);
    const policy = await Policy.findById(quote.policyId);
    const violation = quotePurchaseViolation({ quote, policy, userId: req.user.id });
    if (violation) throw RuleViolation(violation.rule, violation.message);
    if (await Purchase.exists({ quoteId: quote.id })) throw Conflict('This quote has already been used for a purchase');

    const purchase = await Purchase.create({
      userId: req.user.id,
      policyId: policy.id,
      policyName: policy.name,
      category: policy.category,
      quoteId: quote.id,
      sumInsured: quote.input.sumInsured,
      termYears: quote.input.termYears,
      insuredAge: quote.input.age,
      addOns: quote.input.addOns || [],
      totalPremium: quote.totalPremium, // BR-05: amount comes from premium-service, never the client
      currency: quote.currency,
      nominee: req.body.nominee,
    });
    audit('PURCHASE_CREATED', { purchaseId: purchase.id, policyId: policy.id });
    res.status(201).json(purchase);
  },

  async listMyPurchases(req, res) {
    const filter = { userId: req.user.id };
    if (req.query.status) filter.status = req.query.status;
    res.json(await Purchase.find(filter).sort({ createdAt: -1 }));
  },

  async getMyPurchase(req, res) {
    const purchase = await Purchase.findOne({ _id: req.params.id, userId: req.user.id });
    if (!purchase) throw NotFound('Purchase not found');
    res.json(purchase);
  },

  async adminListPurchases(req, res) {
    const filter = {};
    if (req.query.status) filter.status = req.query.status;
    if (req.query.userId) filter.userId = req.query.userId;
    res.json(await paginate(Purchase, filter, req.query));
  },

  async policyReport(req, res) {
    const [byCategory, byStatus, catalog] = await Promise.all([
      Purchase.aggregate([
        { $match: { status: 'ACTIVE' } },
        { $group: { _id: '$category', policiesSold: { $sum: 1 }, premiumWritten: { $sum: '$totalPremium' }, sumInsured: { $sum: '$sumInsured' } } },
        { $sort: { premiumWritten: -1 } },
      ]),
      Purchase.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
      Policy.aggregate([{ $group: { _id: '$status', count: { $sum: 1 } } }]),
    ]);
    const topPolicies = await Purchase.aggregate([
      { $match: { status: 'ACTIVE' } },
      { $group: { _id: '$policyName', sold: { $sum: 1 }, premium: { $sum: '$totalPremium' } } },
      { $sort: { sold: -1 } }, { $limit: 5 },
    ]);
    res.json({
      salesByCategory: byCategory.map((x) => ({ category: x._id, policiesSold: x.policiesSold, premiumWritten: x.premiumWritten, sumInsured: x.sumInsured })),
      purchasesByStatus: Object.fromEntries(byStatus.map((x) => [x._id, x.count])),
      catalogByStatus: Object.fromEntries(catalog.map((x) => [x._id, x.count])),
      topPolicies: topPolicies.map((x) => ({ name: x._id, sold: x.sold, premium: x.premium })),
    });
  },

  async internalGetPolicy(req, res) {
    const policy = await Policy.findById(req.params.id);
    if (!policy) throw NotFound('Policy not found');
    res.json(policy);
  },

  /** BR-33: a purchased policy by its policy number, for the customer chatbot (ownership is checked by the caller). */
  async internalGetPurchaseByNumber(req, res) {
    const purchase = await Purchase.findOne({ policyNumber: req.params.policyNumber });
    if (!purchase) throw NotFound('Policy not found');
    res.json(purchase);
  },

  async internalGetPurchase(req, res) {
    const purchase = await Purchase.findById(req.params.id);
    if (!purchase) throw NotFound('Purchase not found');
    res.json(purchase);
  },

  async internalListUserPurchases(req, res) {
    res.json(await Purchase.find({ userId: req.params.userId }).sort({ createdAt: -1 }));
  },

  async internalActivatePurchase(req, res) {
    const pending = await Purchase.findById(req.params.id);
    if (!pending) throw NotFound('Purchase not found');
    if (pending.status === 'ACTIVE' && pending.paymentId === req.body.paymentId) return res.json(pending); // idempotent
    const period = coveragePeriod(pending.termYears || 1, new Date());
    // Atomic conditional update guards against double activation.
    const purchase = await Purchase.findOneAndUpdate(
      { _id: req.params.id, status: 'PENDING_PAYMENT' },
      { status: 'ACTIVE', paymentId: req.body.paymentId, policyNumber: generatePolicyNumber(pending.category), ...period },
      { new: true },
    );
    if (!purchase) throw RuleViolation('BR-09', 'Purchase is not awaiting payment');
    audit('PURCHASE_ACTIVATED', { purchaseId: purchase.id, policyNumber: purchase.policyNumber });
    notify({
      userId: purchase.userId, type: 'POLICY_ISSUED', title: 'Your policy is active',
      message: `${purchase.policyName} is now active. Policy number ${purchase.policyNumber}, valid until ${purchase.endDate.toISOString().slice(0, 10)}.`,
      metadata: { purchaseId: purchase.id },
    });
    res.json(purchase);
  },
};
