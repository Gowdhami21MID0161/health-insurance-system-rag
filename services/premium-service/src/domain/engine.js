// ============================================================================
// Premium rating engine (pure, deterministic, side-effect free).
// BR-05: the ONLY place premiums are computed. BR-06: eligibility limits.
// ============================================================================
export const TAX_RATE_PCT = 18; // GST on insurance premiums
export const QUOTE_TTL_MINUTES = 30; // BR-07
export const TERM_DISCOUNT_PCT = { 1: 0, 2: 5, 3: 10, 5: 12, 10: 15, 20: 20, 30: 22 };

// Health insurance age bands: [maxAgeInclusive, factor] applied to the eldest insured member.
const AGE_BANDS = [[17, 0.6], [25, 0.85], [35, 1.0], [45, 1.35], [55, 1.85], [60, 2.3], [65, 2.6], [75, 3.2], [200, 3.8]];
export const SMOKER_LOADING_PCT = 25;
// Pre-existing disease (PED) loading per plan type; critical-illness plans carry the highest risk.
const PED_LOADING_PCT = { INDIVIDUAL: 20, FAMILY_FLOATER: 20, SENIOR_CITIZEN: 15, CRITICAL_ILLNESS: 30, TOP_UP: 10 };
export const EXTRA_MEMBER_LOADING_PCT = 45; // family floater: each member beyond the first
export const MAX_MEMBERS = 6;

const round2 = (n) => Math.round(n * 100) / 100;

export class EligibilityError extends Error {
  constructor(message) { super(message); this.rule = 'BR-06'; }
}

export function ageFactor(age) {
  return AGE_BANDS.find(([max]) => age <= max)[1];
}

export function termDiscountPct(termYears) {
  const keys = Object.keys(TERM_DISCOUNT_PCT).map(Number).filter((k) => k <= termYears);
  return TERM_DISCOUNT_PCT[Math.max(...keys)] ?? 0;
}

/** BR-04/BR-06: throws EligibilityError when the input is outside the product's limits. */
export function assertEligible(policy, input) {
  if (policy.status !== 'ACTIVE') throw Object.assign(new EligibilityError('Policy is not available'), { rule: 'BR-04' });
  if (input.age < policy.minAge || input.age > policy.maxAge) {
    throw new EligibilityError(`Age must be between ${policy.minAge} and ${policy.maxAge} for this policy`);
  }
  if (input.sumInsured < policy.minSumInsured || input.sumInsured > policy.maxSumInsured) {
    throw new EligibilityError(`Sum insured must be between ${policy.minSumInsured} and ${policy.maxSumInsured}`);
  }
  const members = input.members ?? 1;
  if (members > 1 && policy.category !== 'FAMILY_FLOATER') {
    throw new EligibilityError('Only family floater plans can cover more than one member');
  }
  if (members < 1 || members > MAX_MEMBERS) throw new EligibilityError(`Members must be between 1 and ${MAX_MEMBERS}`);
  if (!policy.termOptions.includes(input.termYears)) {
    throw new EligibilityError(`Term must be one of: ${policy.termOptions.join(', ')} years`);
  }
  const known = new Set((policy.addOns || []).map((a) => a.code));
  const unknown = (input.addOns || []).filter((c) => !known.has(c));
  if (unknown.length) throw new EligibilityError(`Unknown add-on(s) for this policy: ${unknown.join(', ')}`);
}

/**
 * Health premium:
 * base    = sumInsured / 1000 × ratePerThousand
 * annual  = base × ageFactor(eldest member) + family-floater member loading
 *           + smoker / pre-existing-disease loadings + add-on loadings on base
 * net     = annual × term × (1 − term discount)
 * total   = net + GST
 */
export function calculatePremium(policy, input) {
  assertEligible(policy, input);
  const cat = policy.category;
  const members = input.members ?? 1;
  const basePremium = (input.sumInsured / 1000) * policy.ratePerThousand;
  const af = ageFactor(input.age);
  const ageAdjusted = basePremium * af;

  const riskLoadings = [];
  if (members > 1) {
    const pct = EXTRA_MEMBER_LOADING_PCT * (members - 1);
    riskLoadings.push({ label: `Family floater: ${members - 1} extra member(s) (+${pct}%)`, amount: round2(ageAdjusted * pct / 100) });
  }
  if (input.smoker) {
    riskLoadings.push({ label: `Smoker / tobacco loading (${SMOKER_LOADING_PCT}%)`, amount: round2(ageAdjusted * SMOKER_LOADING_PCT / 100) });
  }
  if (input.preExistingConditions && PED_LOADING_PCT[cat]) {
    riskLoadings.push({ label: `Pre-existing disease loading (${PED_LOADING_PCT[cat]}%)`, amount: round2(ageAdjusted * PED_LOADING_PCT[cat] / 100) });
  }
  const selected = (policy.addOns || []).filter((a) => (input.addOns || []).includes(a.code));
  const addOnLines = selected.map((a) => ({ code: a.code, label: a.name, amount: round2(basePremium * a.loadingPct / 100) }));
  const addOnPremium = round2(addOnLines.reduce((s, a) => s + a.amount, 0));

  const annualPremium = round2(ageAdjusted + riskLoadings.reduce((s, r) => s + r.amount, 0) + addOnPremium);
  const discountPct = termDiscountPct(input.termYears);
  const netPremium = round2(annualPremium * input.termYears * (1 - discountPct / 100));
  const tax = round2(netPremium * TAX_RATE_PCT / 100);
  return {
    members,
    basePremium: round2(basePremium),
    ageFactor: af,
    riskLoadings,
    addOns: addOnLines,
    addOnPremium,
    annualPremium,
    termYears: input.termYears,
    termDiscountPct: discountPct,
    netPremium,
    taxRatePct: TAX_RATE_PCT,
    tax,
    totalPremium: round2(netPremium + tax),
  };
}

export const quoteExpiry = (now = new Date()) => new Date(now.getTime() + QUOTE_TTL_MINUTES * 60_000);
export const isQuoteExpired = (quote, now = new Date()) => new Date(quote.expiresAt) <= now;
