// BR-24 AI claim assessment: the decision and payable amount come ONLY from these deterministic checks.
// The language model (ai/claimAssessor.js) explains the result and adds concerns; it never changes it. Pure.
// Plan figures mirror the policy wording in docs/knowledge-base (Coverage Rules, plan documents, Claims Guide).
import { DOCUMENT_TYPES, missingDocuments, requiredDocumentsFor, amountTier } from './requiredDocuments.js';

export const PLAN_RULES = Object.freeze({
  initialWaitingDays: { DEFAULT: 30, CRITICAL_ILLNESS: 90 },
  specificIllness: { days: 730, plans: ['INDIVIDUAL', 'FAMILY_FLOATER'], terms: /cataract|hernia|joint replacement|knee replacement|hip replacement|kidney stone|renal calcul|nephrolithiasis/ },
  maternity: { plan: 'FAMILY_FLOATER', addOn: 'MATERNITY', waitingDays: 270, cap: 75000 },
  seniorCoPay: { plan: 'SENIOR_CITIZEN', pct: 20, waiverAddOn: 'CO_PAY_WAIVER' },
  topUpDeductible: { plan: 'TOP_UP', amount: 300000 },
  criticalIllness: { plan: 'CRITICAL_ILLNESS', survivalDays: 30 },
  opd: { addOn: 'OPD' },
  ambulanceCap: 5000,
  cataractCapPerEye: 50000,
  submissionWindowDays: 30,
});

// BR-28 repeat-claim history (months between incident dates). Warning only: never refuses a claim.
export const CLAIM_HISTORY_RULES = Object.freeze({ coolingMonths: 6, reviewMonths: 10, countedStatuses: ['SUBMITTED', 'UNDER_REVIEW', 'APPROVED'] });
const MONTH_DAYS = 30.44;

/** BR-28: previous counted claims on the same policy before this incident, and the resulting check. */
export function claimHistoryCheck(claim, history = []) {
  const at = new Date(claim.incidentDate).getTime();
  const prior = history
    .filter((h) => String(h.id || h._id) !== String(claim.id || claim._id))
    .filter((h) => CLAIM_HISTORY_RULES.countedStatuses.includes(h.status) && new Date(h.incidentDate).getTime() <= at)
    .sort((x, y) => new Date(y.incidentDate) - new Date(x.incidentDate));
  const months = prior.length ? Math.round(((at - new Date(prior[0].incidentDate).getTime()) / (MONTH_DAYS * 86_400_000)) * 10) / 10 : null;
  const rule = `A policy can be claimed more than once. A claim within ${CLAIM_HISTORY_RULES.coolingMonths} months of a previous claim on the same policy is flagged so the claims team can make sure the same treatment is not claimed twice; within ${CLAIM_HISTORY_RULES.reviewMonths} months the history gets a routine look. It never refuses a claim on its own.`;
  const summary = { previousClaims: prior.slice(0, 5).map((h) => ({ claimNumber: h.claimNumber, incidentDate: h.incidentDate, status: h.status, amount: h.amount })), monthsSinceLast: months, rule };
  let c;
  if (months === null) c = check('CLAIM_HISTORY', 'Claim history (repeat claims)', 'PASS', 'No previous claim on this policy.');
  else if (months < CLAIM_HISTORY_RULES.coolingMonths) c = check('CLAIM_HISTORY', 'Claim history (repeat claims)', 'WARN', `Previous claim ${prior[0].claimNumber} on this policy was ${months} months before this incident. Repeat claims are allowed; the claims team will check it is not the same treatment claimed twice (BR-28).`);
  else if (months < CLAIM_HISTORY_RULES.reviewMonths) c = check('CLAIM_HISTORY', 'Claim history (repeat claims)', 'WARN', `Previous claim ${prior[0].claimNumber} was ${months} months before this incident (under ${CLAIM_HISTORY_RULES.reviewMonths} months); the claims team will review the claim history.`);
  else c = check('CLAIM_HISTORY', 'Claim history (repeat claims)', 'PASS', `Last claim was ${months} months before this incident.`);
  return { check: c, summary };
}

export function kycCheck(customer) {
  const st = customer?.kycStatus;
  if (st === 'VERIFIED') return check('KYC', 'KYC verified', 'PASS', 'Identity and address documents are verified and approved by the KYC team.');
  if (!customer) return check('KYC', 'KYC verified', 'FAIL', 'Your KYC status could not be confirmed right now. Please try again shortly.', 'NOT_ELIGIBLE');
  if (st === 'AWAITING_APPROVAL') return check('KYC', 'KYC verified', 'FAIL', 'Your KYC documents passed the checks and are waiting for approval by the KYC team. You can file the claim once KYC is approved (BR-25, BR-26).', 'NOT_ELIGIBLE');
  return check('KYC', 'KYC verified', 'FAIL', `KYC is ${String(st || 'NOT_STARTED').replace(/_/g, ' ').toLowerCase()}. Complete KYC (photo ID + address proof) on the KYC page before filing a claim (BR-26).`, 'NOT_ELIGIBLE');
}

export const EXCLUSIONS = [
  ['cosmetic surgery', /cosmetic|aesthetic|rhinoplasty|liposuction|hair transplant|botox/],
  ['alcohol or drug abuse', /alcohol(ic)? (intoxication|abuse|dependence)|under the influence of alcohol|drug abuse|substance abuse|de-?addiction/],
  ['self-inflicted injury', /self[- ]inflicted|suicid|self[- ]harm/],
  ['experimental treatment', /experimental|clinical trial|unproven/],
  ['treatment outside India', /treated (abroad|outside india)|hospital[^\n]{0,60}(dubai|singapore|london|usa|thailand)/],
  ['war or nuclear risk', /\bwar\b|nuclear|radioactive contamination/],
];
const ACCIDENT = /\baccident|road traffic|\brta\b|injur(y|ies|ed)|fracture|\bfall\b|fell from|burns?\b|dog bite|assault/;
const BILL_TYPES = ['HOSPITAL_BILL', 'PHARMACY_BILL', 'AMBULANCE_BILL'];

const DAY = 86_400_000;
const toDay = (d) => (d ? new Date(new Date(d).toISOString().slice(0, 10)) : null);
const daysBetween = (a, b) => Math.round((toDay(b) - toDay(a)) / DAY);
const fmt = (d) => (d ? toDay(d).toISOString().slice(0, 10) : '—');
const inr = (n) => `Rs ${Math.round(n).toLocaleString('en-IN')}`;
const ageOn = (dob, on) => {
  if (!dob) return null;
  const b = new Date(dob); const o = new Date(on);
  return o.getUTCFullYear() - b.getUTCFullYear() - ((o.getUTCMonth() < b.getUTCMonth() || (o.getUTCMonth() === b.getUTCMonth() && o.getUTCDate() < b.getUTCDate())) ? 1 : 0);
};

/** Loose person-name comparison: same first name, or at least two shared name tokens. */
export function namesMatch(a, b) {
  const HONORIFICS = new Set(['mr', 'mrs', 'ms', 'miss', 'master', 'shri', 'smt', 'dr', 'kumari']);
  const tok = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter((t) => t.length > 1 && !HONORIFICS.has(t));
  const x = tok(a); const y = tok(b);
  if (!x.length || !y.length) return null; // unknown
  if (x[0] === y[0]) return true;
  return x.filter((t) => y.includes(t)).length >= 2;
}

export const exclusionsIn = (text) => EXCLUSIONS.filter(([, re]) => re.test(String(text || '').toLowerCase())).map(([name]) => name);

const check = (id, label, status, detail, outcome) => ({ id, label, status, detail, ...(outcome ? { outcome } : {}) });

/** Plan / claim-type compatibility (shared by the pre-check and the assessment). */
export function planCoverCheck(purchase, claimType) {
  const plan = purchase.category;
  const addOns = purchase.addOns || [];
  const ci = PLAN_RULES.criticalIllness.plan;
  if (plan === ci && claimType !== 'CRITICAL_ILLNESS') {
    return check('PLAN_COVER', 'Plan covers this claim type', 'FAIL', 'Critical Illness Shield pays a lump sum on diagnosis of a listed critical illness only. File the claim with type CRITICAL_ILLNESS.', 'NOT_ELIGIBLE');
  }
  if (plan !== ci && claimType === 'CRITICAL_ILLNESS') {
    return check('PLAN_COVER', 'Plan covers this claim type', 'FAIL', `The lump-sum critical illness benefit is only part of Critical Illness Shield. Under ${purchase.policyName} file the treatment as a hospitalisation claim.`, 'NOT_ELIGIBLE');
  }
  if (claimType === 'MATERNITY' && !(plan === PLAN_RULES.maternity.plan && addOns.includes(PLAN_RULES.maternity.addOn))) {
    return check('PLAN_COVER', 'Plan covers this claim type', 'FAIL', 'Maternity is covered only by Family Health Floater with the Maternity add-on.', 'NOT_ELIGIBLE');
  }
  if (claimType === 'OPD' && !addOns.includes(PLAN_RULES.opd.addOn)) {
    return check('PLAN_COVER', 'Plan covers this claim type', 'FAIL', 'Out-patient (OPD) expenses are covered only with the OPD cover add-on, which this policy does not have.', 'NOT_ELIGIBLE');
  }
  return check('PLAN_COVER', 'Plan covers this claim type', 'PASS', `${claimType.replace(/_/g, ' ').toLowerCase()} claims are covered by ${purchase.policyName}${addOns.length ? ` (add-ons: ${addOns.join(', ')})` : ''}.`);
}

/** Claim agent pre-check before filing: personal details, policy status, coverage, remaining cover, waiting period. */
export function precheck({ customer, purchase, approvedTotal = 0, claimType, now = new Date() }) {
  const checks = [];
  const missingProfile = ['phone', 'dateOfBirth'].filter((k) => !customer?.[k]);
  checks.push(customer?.status === 'BLOCKED'
    ? check('ACCOUNT', 'Account status', 'FAIL', 'Your account is blocked. Contact support.', 'NOT_ELIGIBLE')
    : check('ACCOUNT', 'Account status', 'PASS', `Account active for ${customer?.name || 'customer'}.`));
  checks.push(kycCheck(customer));
  checks.push(missingProfile.length
    ? check('PROFILE', 'Personal details', 'WARN', `Please add your ${missingProfile.join(' and ')} in your profile so we can match your documents.`)
    : check('PROFILE', 'Personal details', 'PASS', `Name, phone and date of birth on file${customer.dateOfBirth ? ` (age ${ageOn(customer.dateOfBirth, now)})` : ''}.`));
  const active = purchase.status === 'ACTIVE';
  checks.push(active
    ? check('POLICY_STATUS', 'Policy status', 'PASS', `${purchase.policyName} ${purchase.policyNumber} is active.`)
    : check('POLICY_STATUS', 'Policy status', 'FAIL', `This policy is ${purchase.status}; claims can only be raised on an active policy (BR-10).`, 'NOT_ELIGIBLE'));
  const inCover = active && toDay(now) >= toDay(purchase.startDate) && toDay(now) <= toDay(purchase.endDate);
  checks.push(check('COVERAGE_PERIOD', 'Coverage period', inCover ? 'PASS' : 'WARN', `Covered from ${fmt(purchase.startDate)} to ${fmt(purchase.endDate)}. The treatment date must fall inside this period.`));
  const remaining = Math.max(0, (purchase.sumInsured || 0) - approvedTotal);
  checks.push(check('SUM_INSURED', 'Remaining cover', remaining > 0 ? 'PASS' : 'FAIL', `${inr(remaining)} of ${inr(purchase.sumInsured || 0)} sum insured is available.`, remaining > 0 ? undefined : 'NOT_ELIGIBLE'));
  const wait = PLAN_RULES.initialWaitingDays[purchase.category] || PLAN_RULES.initialWaitingDays.DEFAULT;
  const served = purchase.startDate ? daysBetween(purchase.startDate, now) : 0;
  checks.push(check('WAITING_PERIOD', 'Waiting period', served >= wait ? 'PASS' : 'INFO', served >= wait
    ? `The ${wait}-day initial waiting period is over.`
    : `Illnesses are covered after a ${wait}-day waiting period (ends ${fmt(new Date(toDay(purchase.startDate).getTime() + wait * DAY))}). Accidents are covered from day 1.`));
  if (claimType) checks.push(planCoverCheck(purchase, claimType));
  const eligibleToFile = !checks.some((c) => c.outcome === 'NOT_ELIGIBLE');
  const first = (customer?.name || 'there').split(' ')[0];
  return {
    eligibleToFile,
    checks,
    requiredDocuments: claimType ? requiredDocumentsFor(claimType) : [],
    amountTiers: [1, 100001, 500001].map((x) => amountTier(x)),
    kycStatus: customer?.kycStatus || 'NOT_STARTED',
    customer: { name: customer?.name, email: customer?.email, phone: customer?.phone, dateOfBirth: customer?.dateOfBirth, age: ageOn(customer?.dateOfBirth, now), status: customer?.status, missingProfileFields: missingProfile },
    policy: { purchaseId: purchase.id, policyName: purchase.policyName, policyNumber: purchase.policyNumber, planType: purchase.category, status: purchase.status, sumInsured: purchase.sumInsured, remainingSumInsured: remaining, startDate: purchase.startDate, endDate: purchase.endDate, addOns: purchase.addOns || [], insuredAge: purchase.insuredAge, nominee: purchase.nominee },
    agentMessage: eligibleToFile
      ? `Hi ${first}, I've checked your details and your ${purchase.policyName} policy. ${claimType ? `For a ${claimType.replace(/_/g, ' ').toLowerCase()} claim I'll need the ${requiredDocumentsFor(claimType).filter((d) => d.required).map((d) => d.label.toLowerCase()).join(', ')}.` : 'Tell me what the claim is for and I will list the documents I need.'}`
      : `Hi ${first}, I can't open a claim on this policy yet: ${checks.filter((c) => c.outcome).map((c) => c.detail).join(' ')}`,
  };
}

/**
 * Full assessment of a filed claim with its analysed documents.
 * Returns { decision, recommendedAmount, checks, adjustments, missingDocuments, facts }.
 */
export function assessClaim({ customer, purchase, claim, approvedTotal = 0, now = new Date(), history = [] }) {
  const docs = claim.supportingDocuments || [];
  const checks = [];
  const adjustments = [];
  const plan = purchase.category;
  const addOns = purchase.addOns || [];
  const fieldsOf = (types) => docs.filter((d) => types.includes(d.documentType)).map((d) => d.analysis?.fields || {});
  const all = docs.map((d) => d.analysis?.fields || {});
  const pick = (key, preferTypes = []) => (fieldsOf(preferTypes).find((f) => f[key]) || all.find((f) => f[key]) || {})[key] || null;

  // ---- 1. required documents (BR-22)
  const missing = missingDocuments(claim.claimType, docs.map((d) => d.documentType), claim.amount);
  checks.push(missing.length
    ? check('REQUIRED_DOCUMENTS', 'Required documents', 'FAIL', `Still needed: ${missing.map((t) => DOCUMENT_TYPES[t].label).join(', ')}.`, 'NEEDS_MORE_INFO')
    : check('REQUIRED_DOCUMENTS', 'Required documents', 'PASS', `All ${requiredDocumentsFor(claim.claimType, [], claim.amount).filter((d) => d.required).length} required documents received.`));

  // ---- 2. documents are what they claim to be, and readable
  const wrong = docs.filter((d) => d.analysis && d.analysis.typeMatches === false);
  const requiredTypes = requiredDocumentsFor(claim.claimType, [], claim.amount).filter((d) => d.required).map((d) => d.type);
  const onlyWrong = requiredTypes.filter((t) => {
    const ofType = docs.filter((d) => d.documentType === t);
    return ofType.length && ofType.every((d) => d.analysis?.typeMatches === false);
  });
  if (onlyWrong.length) {
    checks.push(check('DOCUMENT_TYPES', 'Documents match their type', 'FAIL', `${onlyWrong.map((t) => `The ${DOCUMENT_TYPES[t].label.toLowerCase()} you uploaded looks like a ${DOCUMENT_TYPES[docs.find((d) => d.documentType === t).analysis.detectedType]?.label.toLowerCase() || 'different document'}`).join('. ')}. Please upload the correct document.`, 'NEEDS_MORE_INFO'));
  } else if (wrong.length) {
    checks.push(check('DOCUMENT_TYPES', 'Documents match their type', 'WARN', `${wrong.map((d) => `"${d.fileName}" was uploaded as ${DOCUMENT_TYPES[d.documentType].label} but looks like ${DOCUMENT_TYPES[d.analysis.detectedType]?.label || 'something else'}`).join('; ')}.`));
  } else if (docs.length) {
    checks.push(check('DOCUMENT_TYPES', 'Documents match their type', 'PASS', 'Every document matches the type it was uploaded as.'));
  }
  const unreadable = docs.filter((d) => d.analysis?.status === 'NEEDS_MANUAL_REVIEW');
  if (unreadable.length) checks.push(check('READABILITY', 'Documents readable', 'WARN', `${unreadable.map((d) => d.fileName).join(', ')} could not be read automatically; the claims team will verify ${unreadable.length > 1 ? 'them' : 'it'} manually.`));

  // ---- 3. identity: the documents belong to the insured person
  const idName = pick('patientName', ['ID_PROOF']);
  const patientName = pick('patientName', ['DISCHARGE_SUMMARY', 'HOSPITAL_BILL', 'DIAGNOSTIC_REPORT', 'DOCTOR_CERTIFICATE', 'PRESCRIPTION']);
  const holderAge = ageOn(customer?.dateOfBirth, purchase.startDate || now);
  const holderIsInsured = holderAge !== null && purchase.insuredAge != null && Math.abs(holderAge - purchase.insuredAge) <= 1;
  const strict = holderIsInsured && plan !== 'FAMILY_FLOATER';
  const nameToCheck = idName || patientName;
  const holderMatch = namesMatch(nameToCheck, customer?.name);
  if (holderMatch === null) {
    checks.push(check('IDENTITY', 'Patient identity', 'WARN', 'The patient name could not be read from the documents; the claims team will verify identity.'));
  } else if (holderMatch) {
    checks.push(check('IDENTITY', 'Patient identity', 'PASS', `Documents are in the name of ${nameToCheck}, matching the policy holder ${customer.name}.`));
  } else if (strict) {
    checks.push(check('IDENTITY', 'Patient identity', 'FAIL', `Documents are in the name of ${nameToCheck}, but the insured person on this individual policy is ${customer.name}.`, 'NOT_ELIGIBLE'));
  } else {
    checks.push(check('IDENTITY', 'Patient identity', 'WARN', `Documents are in the name of ${nameToCheck}. ${plan === 'FAMILY_FLOATER' ? 'Check that this person is a covered family member.' : `The insured person may differ from the account holder ${customer?.name}; the claims team will confirm.`}`));
  }
  if (idName && patientName && namesMatch(idName, patientName) === false) {
    checks.push(check('IDENTITY_CONSISTENCY', 'Same patient on all documents', 'WARN', `The ID proof is for ${idName} but the medical documents are for ${patientName}.`));
  }
  const idDob = pick('dateOfBirth', ['ID_PROOF']);
  if (strict && idDob && customer?.dateOfBirth && fmt(idDob) !== fmt(customer.dateOfBirth)) {
    checks.push(check('DATE_OF_BIRTH', 'Date of birth', 'WARN', `The ID proof shows date of birth ${fmt(idDob)}; your profile says ${fmt(customer.dateOfBirth)}.`));
  }

  // ---- 4. policy status and coverage period (BR-10)
  const admission = pick('admissionDate', ['DISCHARGE_SUMMARY', 'HOSPITAL_BILL']);
  const discharge = pick('dischargeDate', ['DISCHARGE_SUMMARY', 'HOSPITAL_BILL']);
  const treatmentDate = admission || claim.incidentDate;
  if (purchase.status !== 'ACTIVE') {
    checks.push(check('POLICY_STATUS', 'Policy active', 'FAIL', `The policy is ${purchase.status}.`, 'NOT_ELIGIBLE'));
  } else if (toDay(treatmentDate) < toDay(purchase.startDate) || toDay(treatmentDate) > toDay(purchase.endDate)) {
    checks.push(check('COVERAGE_PERIOD', 'Treatment within coverage', 'FAIL', `Treatment on ${fmt(treatmentDate)} is outside the coverage period ${fmt(purchase.startDate)} – ${fmt(purchase.endDate)}.`, 'NOT_ELIGIBLE'));
  } else {
    checks.push(check('COVERAGE_PERIOD', 'Treatment within coverage', 'PASS', `Treatment on ${fmt(treatmentDate)} is within the coverage period ${fmt(purchase.startDate)} – ${fmt(purchase.endDate)}.`));
  }

  // ---- 5. dates are consistent
  const dateIssues = [];
  if (admission && discharge && toDay(discharge) < toDay(admission)) dateIssues.push(`discharge (${fmt(discharge)}) is before admission (${fmt(admission)})`);
  if (admission && Math.abs(daysBetween(claim.incidentDate, admission)) > 7) dateIssues.push(`admission on ${fmt(admission)} is more than a week from the incident date ${fmt(claim.incidentDate)} you entered`);
  if (discharge && toDay(discharge) > toDay(now)) dateIssues.push(`discharge date ${fmt(discharge)} is in the future`);
  checks.push(dateIssues.length
    ? check('DATES', 'Dates consistent', 'WARN', `Please check: ${dateIssues.join('; ')}.`)
    : check('DATES', 'Dates consistent', admission ? 'PASS' : 'INFO', admission ? `Admitted ${fmt(admission)}${discharge ? `, discharged ${fmt(discharge)}` : ''}.` : 'No admission date found in the documents; the incident date is used.'));
  if (discharge && daysBetween(discharge, now) > PLAN_RULES.submissionWindowDays) {
    checks.push(check('SUBMISSION_WINDOW', 'Submitted on time', 'WARN', `Reimbursement claims should be filed within ${PLAN_RULES.submissionWindowDays} days of discharge; this one is ${daysBetween(discharge, now)} days after discharge.`));
  }

  // ---- 6. permanent exclusions
  const narrative = [claim.description, ...all.map((f) => [f.diagnosis, f.procedures].filter(Boolean).join(' '))].join('\n');
  const excluded = [...new Set([...exclusionsIn(narrative), ...docs.flatMap((d) => (d.analysis?.redFlags || []).map((r) => r.replace(/^Mentions /, '')))])]
    .filter((e) => EXCLUSIONS.some(([name]) => name === e));
  checks.push(excluded.length
    ? check('EXCLUSIONS', 'Permanent exclusions', 'FAIL', `The documents indicate ${excluded.join(', ')}, which is permanently excluded under all SecureLife plans.`, 'NOT_ELIGIBLE')
    : check('EXCLUSIONS', 'Permanent exclusions', 'PASS', 'No permanently excluded treatment found.'));

  // ---- 7. plan covers the claim type
  checks.push(planCoverCheck(purchase, claim.claimType));

  // ---- 8. waiting periods
  const accident = ACCIDENT.test(narrative.toLowerCase()) || all.some((f) => f.accident);
  const diagnosis = pick('diagnosis', ['DISCHARGE_SUMMARY', 'DIAGNOSTIC_REPORT', 'DOCTOR_CERTIFICATE']);
  const served = daysBetween(purchase.startDate, treatmentDate);
  const wait = PLAN_RULES.initialWaitingDays[plan] || PLAN_RULES.initialWaitingDays.DEFAULT;
  if (accident) {
    checks.push(check('WAITING_PERIOD', 'Waiting period', 'PASS', 'Accidental injury: covered from day 1 with no waiting period.'));
  } else if (served < wait) {
    checks.push(check('WAITING_PERIOD', 'Waiting period', 'FAIL', `Illness treated ${served} days after the policy started; the ${wait}-day initial waiting period was not over.`, 'NOT_ELIGIBLE'));
  } else {
    checks.push(check('WAITING_PERIOD', 'Waiting period', 'PASS', `Treatment ${served} days after the policy started; the ${wait}-day initial waiting period is over.`));
  }
  const specific = PLAN_RULES.specificIllness;
  if (!accident && specific.plans.includes(plan) && specific.terms.test(narrative.toLowerCase()) && served < specific.days) {
    checks.push(check('SPECIFIC_ILLNESS', 'Specific-illness waiting period', 'FAIL', `${(narrative.toLowerCase().match(specific.terms) || [''])[0]} has a 2-year waiting period under ${purchase.policyName}; the policy is only ${served} days old.`, 'NOT_ELIGIBLE'));
  }
  if (claim.claimType === 'MATERNITY' && plan === PLAN_RULES.maternity.plan && served < PLAN_RULES.maternity.waitingDays) {
    checks.push(check('MATERNITY_WAITING', 'Maternity waiting period', 'FAIL', `Maternity is covered after 9 months; the policy was ${served} days old at admission.`, 'NOT_ELIGIBLE'));
  }

  // ---- 9. amount: bills, sub-limits, co-pay, deductible, remaining sum insured
  const bills = docs.filter((d) => BILL_TYPES.includes(d.documentType)).map((d) => d.analysis?.fields?.billTotal).filter((n) => n > 0);
  const billed = bills.length ? bills.reduce((a, b) => a + b, 0) : null;
  let payable = claim.amount;
  if (plan === PLAN_RULES.criticalIllness.plan) {
    payable = Math.min(claim.amount, purchase.sumInsured);
    adjustments.push(`Critical Illness Shield pays a lump sum equal to the sum insured (${inr(purchase.sumInsured)}); capped at the amount claimed.`);
    const diagnosedOn = pick('diagnosisDate', ['DIAGNOSTIC_REPORT', 'DOCTOR_CERTIFICATE']) || pick('documentDate', ['DIAGNOSTIC_REPORT']) || claim.incidentDate;
    const survived = daysBetween(diagnosedOn, now);
    if (daysBetween(purchase.startDate, diagnosedOn) < wait) {
      checks.push(check('CI_WAITING', 'Diagnosis after waiting period', 'FAIL', `Diagnosed on ${fmt(diagnosedOn)}, within the 90-day waiting period.`, 'NOT_ELIGIBLE'));
    }
    checks.push(survived >= PLAN_RULES.criticalIllness.survivalDays
      ? check('SURVIVAL_PERIOD', 'Survival period', 'PASS', `${survived} days since diagnosis (minimum 30).`)
      : check('SURVIVAL_PERIOD', 'Survival period', 'FAIL', `The benefit is payable 30 days after diagnosis (${fmt(diagnosedOn)}). Re-run the assessment after ${fmt(new Date(toDay(diagnosedOn).getTime() + 30 * DAY))}.`, 'NEEDS_MORE_INFO'));
  } else if (billed === null) {
    checks.push(check('BILL_AMOUNT', 'Bills support the amount', 'WARN', `No bill total could be read; the claimed ${inr(claim.amount)} is used and will be verified by the claims team.`));
  } else if (billed + 1 < claim.amount) {
    payable = billed;
    checks.push(check('BILL_AMOUNT', 'Bills support the amount', 'WARN', `Bills total ${inr(billed)} but ${inr(claim.amount)} was claimed. The estimate is limited to the billed amount.`));
    adjustments.push(`Limited to the billed total ${inr(billed)}.`);
  } else {
    checks.push(check('BILL_AMOUNT', 'Bills support the amount', 'PASS', `Bills total ${inr(billed)}, covering the ${inr(claim.amount)} claimed.`));
  }
  if (claim.claimType === 'AMBULANCE' && payable > PLAN_RULES.ambulanceCap) {
    payable = PLAN_RULES.ambulanceCap;
    adjustments.push(`Road ambulance is limited to ${inr(PLAN_RULES.ambulanceCap)} per hospitalisation.`);
  }
  if (/cataract/.test(narrative.toLowerCase()) && payable > PLAN_RULES.cataractCapPerEye) {
    payable = PLAN_RULES.cataractCapPerEye;
    adjustments.push(`Cataract surgery is limited to ${inr(PLAN_RULES.cataractCapPerEye)} per eye.`);
  }
  if (claim.claimType === 'MATERNITY' && payable > PLAN_RULES.maternity.cap) {
    payable = PLAN_RULES.maternity.cap;
    adjustments.push(`Maternity is limited to ${inr(PLAN_RULES.maternity.cap)} per delivery.`);
  }
  if (plan === PLAN_RULES.topUpDeductible.plan) {
    const ded = PLAN_RULES.topUpDeductible.amount;
    if (payable <= ded) {
      checks.push(check('DEDUCTIBLE', 'Above the deductible', 'FAIL', `Super Top-Up pays only above the ${inr(ded)} yearly deductible; this claim is ${inr(payable)}.`, 'NOT_ELIGIBLE'));
    } else {
      adjustments.push(`Super Top-Up deductible of ${inr(ded)} deducted.`);
    }
    payable = Math.max(0, payable - ded);
  }
  if (plan === PLAN_RULES.seniorCoPay.plan) {
    if (addOns.includes(PLAN_RULES.seniorCoPay.waiverAddOn)) adjustments.push('Co-payment waiver add-on: no 20% co-payment.');
    else { payable *= (100 - PLAN_RULES.seniorCoPay.pct) / 100; adjustments.push('Senior Citizen Care 20% co-payment applied (SecureLife pays 80%).'); }
  }
  const remaining = Math.max(0, purchase.sumInsured - approvedTotal);
  if (claim.amount > remaining) {
    checks.push(check('SUM_INSURED', 'Within remaining sum insured', 'FAIL', `Claimed ${inr(claim.amount)} but only ${inr(remaining)} of cover remains (BR-11).`, 'NOT_ELIGIBLE'));
  } else {
    checks.push(check('SUM_INSURED', 'Within remaining sum insured', 'PASS', `${inr(remaining)} of cover remains.`));
  }
  payable = Math.round(Math.min(payable, remaining));

  // ---- KYC (BR-26), amount tier (BR-27), repeat claims (BR-28)
  checks.push(kycCheck(customer));
  const tierInfo = amountTier(claim.amount);
  checks.push(check('AMOUNT_TIER', 'Claim amount tier', 'INFO', `${tierInfo.label}: ${tierInfo.reviewLevel}${tierInfo.extraDocuments.length ? `; extra documents required: ${tierInfo.extraDocuments.map((t) => DOCUMENT_TYPES[t].label).join(', ')}` : ''}.`));
  const historyResult = claimHistoryCheck(claim, history);
  checks.push(historyResult.check);

  const decision = checks.some((c) => c.outcome === 'NOT_ELIGIBLE') ? 'NOT_ELIGIBLE'
    : checks.some((c) => c.outcome === 'NEEDS_MORE_INFO') ? 'NEEDS_MORE_INFO' : 'ELIGIBLE';
  return {
    decision,
    recommendedAmount: decision === 'ELIGIBLE' ? payable : 0,
    estimatedAmount: payable,
    checks,
    adjustments,
    missingDocuments: missing,
    tier: { level: tierInfo.level, label: tierInfo.label, reviewLevel: tierInfo.reviewLevel },
    claimHistory: historyResult.summary,
    facts: { accident, diagnosis, admission, discharge, billed, patientName: patientName || idName, treatmentDate: fmt(treatmentDate) },
  };
}

/** Customer-friendly fallback summary when no language model is configured. */
export function ruleSummary(result, claim) {
  const fails = result.checks.filter((c) => c.status === 'FAIL').map((c) => c.detail);
  const warns = result.checks.filter((c) => c.status === 'WARN').map((c) => c.detail);
  if (result.decision === 'ELIGIBLE') {
    return `Your ${claim.claimType.replace(/_/g, ' ').toLowerCase()} claim meets the policy conditions. Estimated payable amount: ${inr(result.recommendedAmount)}${result.adjustments.length ? ` (${result.adjustments.join(' ')})` : ''}. The claims team will confirm the final amount.${warns.length ? ` Points to verify: ${warns.join(' ')}` : ''}`;
  }
  if (result.decision === 'NEEDS_MORE_INFO') return `I need a little more before this claim can go to the claims team: ${fails.join(' ')}`;
  return `Based on the policy conditions this claim does not appear to be payable: ${fails.join(' ')} The claims team will review it and make the final decision.`;
}
