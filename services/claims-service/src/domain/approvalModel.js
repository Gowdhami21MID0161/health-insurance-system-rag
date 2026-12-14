// BR-29 advisory approval model. Pure: feature engineering, logistic-regression training (batch gradient
// descent with L2), prediction with per-feature contributions, evaluation (accuracy, AUC) and approval patterns.
// It never changes the BR-24 decision and is never shown to customers.

export const FEATURES = Object.freeze([
  { name: 'area_rural', label: 'Rural address' },
  { name: 'area_semi_urban', label: 'Semi-urban address' },
  { name: 'tier2', label: 'Tier 2 amount (Rs 1-5 lakh)' },
  { name: 'tier3', label: 'Tier 3 amount (above Rs 5 lakh)' },
  { name: 'type_critical_illness', label: 'Critical illness claim' },
  { name: 'type_maternity', label: 'Maternity claim' },
  { name: 'type_day_care', label: 'Day-care claim' },
  { name: 'type_opd', label: 'OPD claim' },
  { name: 'policy_age', label: 'Policy age (longer is better)' },
  { name: 'prior_claim_6m', label: 'Previous claim within 6 months' },
  { name: 'prior_claim_10m', label: 'Previous claim 6-10 months before' },
  { name: 'docs_complete', label: 'All documents complete and readable' },
  { name: 'rules_eligible', label: 'Rule engine: eligible' },
  { name: 'rules_not_eligible', label: 'Rule engine: not eligible' },
]);

export const AREA_LABELS = { URBAN: 'Urban (metro / city)', SEMI_URBAN: 'Semi-urban (town)', RURAL: 'Rural (village)', UNKNOWN: 'Unknown' };

/** A claim summarised into the model's raw inputs (also stored on the assessment for later training). */
export function claimFeatures({ areaType, claimType, amount, policyAgeDays, monthsSinceLastClaim, docsComplete, ruleDecision }) {
  return {
    areaType: ['URBAN', 'SEMI_URBAN', 'RURAL'].includes(areaType) ? areaType : 'UNKNOWN',
    claimType,
    amount: Number(amount) || 0,
    policyAgeDays: Math.max(0, Math.round(policyAgeDays || 0)),
    monthsSinceLastClaim: monthsSinceLastClaim ?? null,
    docsComplete: Boolean(docsComplete),
    ruleDecision,
  };
}

export function vectorize(r) {
  const m = r.monthsSinceLastClaim;
  return [
    r.areaType === 'RURAL' ? 1 : 0,
    r.areaType === 'SEMI_URBAN' ? 1 : 0,
    r.amount > 100_000 && r.amount <= 500_000 ? 1 : 0,
    r.amount > 500_000 ? 1 : 0,
    r.claimType === 'CRITICAL_ILLNESS' ? 1 : 0,
    r.claimType === 'MATERNITY' ? 1 : 0,
    r.claimType === 'DAY_CARE' ? 1 : 0,
    r.claimType === 'OPD' ? 1 : 0,
    Math.min(1, Math.log1p(r.policyAgeDays || 0) / Math.log1p(3650)),
    m !== null && m !== undefined && m < 6 ? 1 : 0,
    m !== null && m !== undefined && m >= 6 && m < 10 ? 1 : 0,
    r.docsComplete ? 1 : 0,
    r.ruleDecision === 'ELIGIBLE' ? 1 : 0,
    r.ruleDecision === 'NOT_ELIGIBLE' ? 1 : 0,
  ];
}

const sigmoid = (z) => 1 / (1 + Math.exp(-z));

/** Logistic regression by batch gradient descent with L2 regularisation. rows: [{ ...features, approved: 0|1 }]. */
export function trainModel(rows, { epochs = 500, lr = 0.8, l2 = 0.001, version = 'v1', now = new Date() } = {}) {
  if (!rows.length) throw new Error('No training data');
  const data = rows.map((r) => ({ x: vectorize(r), y: r.approved ? 1 : 0 }));
  // deterministic 80/20 split
  const train = data.filter((_, i) => i % 5 !== 0);
  const test = data.filter((_, i) => i % 5 === 0);
  const n = FEATURES.length;
  const w = new Array(n).fill(0);
  let b = 0;
  for (let e = 0; e < epochs; e += 1) {
    const gw = new Array(n).fill(0);
    let gb = 0;
    for (const { x, y } of train) {
      const err = sigmoid(b + x.reduce((s, v, i) => s + v * w[i], 0)) - y;
      for (let i = 0; i < n; i += 1) gw[i] += err * x[i];
      gb += err;
    }
    for (let i = 0; i < n; i += 1) w[i] -= lr * (gw[i] / train.length + l2 * w[i]);
    b -= lr * (gb / train.length);
  }
  const model = { version, trainedAt: now.toISOString(), samples: rows.length, bias: b, weights: w };
  const evalSet = test.length ? test : train;
  const scored = evalSet.map(({ x, y }) => ({ p: sigmoid(b + x.reduce((s, v, i) => s + v * w[i], 0)), y }));
  model.accuracy = Math.round((scored.filter((s) => (s.p >= 0.5 ? 1 : 0) === s.y).length / scored.length) * 1000) / 1000;
  model.auc = Math.round(auc(scored) * 1000) / 1000;
  return model;
}

export function auc(scored) {
  const pos = scored.filter((s) => s.y === 1).length;
  const neg = scored.length - pos;
  if (!pos || !neg) return 0.5;
  const sorted = [...scored].sort((a, b) => a.p - b.p);
  let rankSum = 0;
  sorted.forEach((s, i) => { if (s.y === 1) rankSum += i + 1; });
  return (rankSum - (pos * (pos + 1)) / 2) / (pos * neg);
}

export function summarizeModel(model) {
  return {
    version: model.version, trainedAt: model.trainedAt, samples: model.samples, accuracy: model.accuracy, auc: model.auc,
    features: FEATURES.map((f, i) => ({ name: f.name, label: f.label, weight: Math.round(model.weights[i] * 1000) / 1000 })),
  };
}

/** Advisory prediction with the strongest contributing factors. */
export function predictApproval(model, features) {
  const x = vectorize(features);
  const contributions = x.map((v, i) => ({ feature: FEATURES[i].name, label: FEATURES[i].label, effect: Math.round(v * model.weights[i] * 100) / 100 }));
  const p = sigmoid(model.bias + x.reduce((s, v, i) => s + v * model.weights[i], 0));
  return {
    probability: Math.round(p * 1000) / 1000,
    band: p >= 0.7 ? 'HIGH' : p >= 0.4 ? 'MEDIUM' : 'LOW',
    areaType: features.areaType || 'UNKNOWN',
    modelVersion: model.version,
    factors: contributions.filter((c) => c.effect !== 0).sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect)).slice(0, 5),
    note: 'Advisory only: learned from historical decisions. The decision comes from the policy rules and the claims team.',
  };
}

// ------------------------------------------------------------------ approval patterns (AD-14)
const tierOf = (amount) => (amount > 500_000 ? 3 : amount > 100_000 ? 2 : 1);
const historyOf = (m) => (m === null || m === undefined ? 'NONE' : m < 6 ? 'WITHIN_6M' : m < 10 ? 'WITHIN_10M' : 'OLDER');
const HISTORY_LABELS = { NONE: 'No previous claim', WITHIN_6M: 'Previous claim < 6 months', WITHIN_10M: 'Previous claim 6-10 months', OLDER: 'Previous claim > 10 months' };

function group(rows, keyFn, labelFn, order) {
  const map = new Map();
  for (const r of rows) {
    const k = keyFn(r);
    const g = map.get(k) || { key: String(k), label: labelFn(k), claims: 0, approved: 0, amount: 0 };
    g.claims += 1; g.approved += r.approved ? 1 : 0; g.amount += r.amount;
    map.set(k, g);
  }
  const out = [...map.values()].map((g) => ({ key: g.key, label: g.label, claims: g.claims, approvalRatePct: Math.round((g.approved / g.claims) * 1000) / 10, avgAmount: Math.round(g.amount / g.claims) }));
  return order ? out.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key)) : out.sort((a, b) => b.claims - a.claims);
}

export function approvalPatterns(rows) {
  return {
    byArea: group(rows, (r) => r.areaType, (k) => AREA_LABELS[k] || k, ['URBAN', 'SEMI_URBAN', 'RURAL', 'UNKNOWN']),
    byTier: group(rows, (r) => tierOf(r.amount), (k) => ['', 'Tier 1 (up to Rs 1 lakh)', 'Tier 2 (Rs 1-5 lakh)', 'Tier 3 (above Rs 5 lakh)'][k], ['1', '2', '3']),
    byType: group(rows, (r) => r.claimType, (k) => String(k).replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())),
    byHistory: group(rows, (r) => historyOf(r.monthsSinceLastClaim), (k) => HISTORY_LABELS[k], ['NONE', 'OLDER', 'WITHIN_10M', 'WITHIN_6M']),
  };
}

// ------------------------------------------------------------------ seeded historical dataset
function rng(seed) { // mulberry32
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Historical decided claims (synthetic, reproducible) representing past portfolio behaviour:
 * rural claims more often arrive with incomplete documents and from smaller hospitals, urban claims are larger,
 * repeat claims within months are mostly declined, and bigger claims face stricter review.
 */
export function historicalClaims(count = 3000, seed = 20240601) {
  const r = rng(seed);
  const pick = (pairs) => { let x = r(); for (const [v, p] of pairs) { if ((x -= p) <= 0) return v; } return pairs[pairs.length - 1][0]; };
  const rows = [];
  for (let i = 0; i < count; i += 1) {
    const areaType = pick([['URBAN', 0.5], ['SEMI_URBAN', 0.28], ['RURAL', 0.22]]);
    const claimType = pick([['HOSPITALIZATION', 0.55], ['DAY_CARE', 0.12], ['CRITICAL_ILLNESS', 0.08], ['MATERNITY', 0.07], ['OPD', 0.1], ['PRE_POST_HOSPITALIZATION', 0.05], ['AMBULANCE', 0.03]]);
    const scale = areaType === 'URBAN' ? 1.35 : areaType === 'SEMI_URBAN' ? 1 : 0.7;
    const base = { HOSPITALIZATION: 70_000, DAY_CARE: 45_000, CRITICAL_ILLNESS: 400_000, MATERNITY: 60_000, OPD: 3_000, PRE_POST_HOSPITALIZATION: 15_000, AMBULANCE: 4_000 }[claimType];
    const amount = Math.round(base * scale * Math.exp((r() - 0.5) * 1.6) / 100) * 100;
    const policyAgeDays = Math.round(Math.exp(r() * Math.log(2500)));
    const hasPrior = r() < 0.22;
    const monthsSinceLastClaim = hasPrior ? Math.round(r() * 24 * 10) / 10 : null;
    const docsComplete = r() < (areaType === 'RURAL' ? 0.68 : areaType === 'SEMI_URBAN' ? 0.82 : 0.9);
    const ruleDecision = !docsComplete ? pick([['NEEDS_MORE_INFO', 0.7], ['ELIGIBLE', 0.3]])
      : policyAgeDays < 30 && claimType !== 'AMBULANCE' ? pick([['NOT_ELIGIBLE', 0.75], ['ELIGIBLE', 0.25]])
        : pick([['ELIGIBLE', 0.86], ['NOT_ELIGIBLE', 0.14]]); // BR-28: a recent repeat claim is a warning, not a refusal
    const row = { areaType, claimType, amount, policyAgeDays, monthsSinceLastClaim, docsComplete, ruleDecision };
    const x = vectorize(row);
    const truth = [-0.15, -0.05, -0.35, -0.75, -0.2, 0, 0.1, 0.2, 0.6, -2.1, -0.7, 1.1, 2.4, -2.6];
    const p = sigmoid(-0.6 + x.reduce((s, v, k) => s + v * truth[k], 0));
    rows.push({ ...row, approved: r() < p ? 1 : 0, source: 'historical' });
  }
  return rows;
}
