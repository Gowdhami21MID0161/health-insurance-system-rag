import { config, serviceClient, NotFound, RuleViolation } from '@ims/common';
import { Quote } from './models/Quote.js';
import { calculatePremium, quoteExpiry, EligibilityError } from './domain/engine.js';

const policies = () => serviceClient(config.services.policy);

export const handlers = {
  async calculateQuote(req, res) {
    const input = { members: 1, smoker: false, preExistingConditions: false, addOns: [], ...req.body };
    const policy = await policies().get(`/internal/policies/${input.policyId}`);
    let breakdown;
    try {
      breakdown = calculatePremium(policy, input);
    } catch (err) {
      if (err instanceof EligibilityError) throw RuleViolation(err.rule, err.message);
      throw err;
    }
    const quote = await Quote.create({
      policyId: policy.id,
      policyName: policy.name,
      category: policy.category,
      userId: req.user?.id,
      input,
      breakdown,
      totalPremium: breakdown.totalPremium,
      expiresAt: quoteExpiry(),
    });
    res.status(201).json(quote);
  },

  async getQuote(req, res) {
    const quote = await Quote.findOne({ _id: req.params.id, userId: req.user.id });
    if (!quote) throw NotFound('Quote not found');
    res.json(quote);
  },

  async internalGetQuote(req, res) {
    const quote = await Quote.findById(req.params.id);
    if (!quote) throw NotFound('Quote not found');
    res.json(quote);
  },
};
