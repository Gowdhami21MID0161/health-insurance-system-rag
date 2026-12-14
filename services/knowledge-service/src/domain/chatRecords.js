// BR-33: compact, masked views of the customer's own records for the chatbot, the next steps that solve each
// issue (with a link to the page where the customer acts), and plain-text answers for the rule-based planner.
// Pure functions (harness-tested).
import { maskPii } from './guardrails.js';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const dmy = (v) => {
  if (!v) return '-';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : `${String(d.getUTCDate()).padStart(2, '0')} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
export const inr = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? '-' : `₹${Math.round(Number(n)).toLocaleString('en-IN')}`);
const words = (s) => String(s || '').replace(/_/g, ' ').toLowerCase();
const MAX_REOPENS = 3;

/** Age in whole years on `today` (null without a date of birth). */
export function ageOn(dob, today = new Date()) {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  let a = today.getUTCFullYear() - d.getUTCFullYear();
  const m = today.getUTCMonth() - d.getUTCMonth();
  if (m < 0 || (m === 0 && today.getUTCDate() < d.getUTCDate())) a -= 1;
  return a;
}

export function accountCard(u) {
  if (!u) return null;
  const d = String(u.phone || '').replace(/\D/g, '');
  return { name: u.name, email: u.email, phone: d.length >= 4 ? `XXXXXX${d.slice(-4)}` : null, dateOfBirth: u.dateOfBirth ? dmy(u.dateOfBirth) : null, age: ageOn(u.dateOfBirth), status: u.status, kycStatus: u.kycStatus || 'NOT_STARTED' };
}

export function policyCard(p) {
  if (!p) return null;
  return {
    policyNumber: p.policyNumber || null, purchaseId: String(p.id || p._id), plan: p.policyName, planType: p.category, status: p.status,
    sumInsured: p.sumInsured, coverFrom: dmy(p.startDate), coverTo: dmy(p.endDate), addOns: p.addOns || [], ownerId: p.userId ? String(p.userId) : null,
  };
}

export function claimCard(c) {
  if (!c) return null;
  const a = c.aiAssessment || {};
  return {
    claimId: String(c.id || c._id), claimNumber: c.claimNumber, status: c.status, type: c.claimType, amount: c.amount, incidentDate: dmy(c.incidentDate),
    policyNumber: c.policyNumber || null, purchaseId: c.purchaseId ? String(c.purchaseId) : null, ownerId: c.userId ? String(c.userId) : null,
    aiDecision: a.decision || null, payable: a.payableAmount ?? null, approvedAmount: c.approvedAmount ?? null,
    issues: (a.checks || []).filter((k) => k.status === 'FAIL' || k.status === 'WARN').map((k) => ({ check: k.label || k.id, id: k.id, status: k.status, detail: maskPii(k.detail || '') })),
    documents: (c.supportingDocuments || []).map((d) => ({ type: d.documentType, file: d.fileName, dateIssue: d.analysis?.coverageIssue ? maskPii(d.analysis.coverageIssue) : null })),
    missingDocuments: (c.requiredDocuments || []).filter((d) => d.required && !d.uploaded).map((d) => d.label),
    rejectionReason: c.rejectionReason || null, reopenCount: c.reopenCount || 0,
    lastEvents: (c.timeline || []).slice(-3).map((t) => ({ at: dmy(t.at), status: t.status, note: maskPii(t.note || '') })),
  };
}

// Checks a customer cannot fix by editing the claim (same list as the claim page's FIX_WHERE 'none').
const NOT_FIXABLE = /^(WAITING_PERIOD|CI_WAITING|MATERNITY_WAITING|SURVIVAL_PERIOD|SPECIFIC_ILLNESS|EXCLUSIONS|CLAIM_HISTORY|POLICY_STATUS|KYC|ACCOUNT)$/;

/** Next steps that solve a claim's issue, and the page link (BR-33). */
export function claimAdvice(c) {
  const link = { label: `Open ${c.claimNumber}`, to: `/claims/${c.claimId}` };
  const steps = [];
  const canReopen = c.reopenCount < MAX_REOPENS;
  const fails = c.issues.filter((i) => i.status === 'FAIL');
  const fixable = fails.filter((i) => !NOT_FIXABLE.test(i.id || ''));
  const unfixable = fails.filter((i) => NOT_FIXABLE.test(i.id || ''));
  switch (c.status) {
    case 'DOCUMENTS_PENDING': {
      const flagged = c.documents.filter((d) => d.dateIssue);
      for (const d of flagged) steps.push(`Remove ${d.file} - ${d.dateIssue.replace(/^[^:]+:\s*/, '')} Then upload a document dated inside your cover.`);
      if (c.missingDocuments.length) steps.push(`Open the claim and upload the missing required documents: ${c.missingDocuments.join(', ')}. Then click "Submit for AI assessment".`);
      if (!flagged.length && !c.missingDocuments.length) steps.push('All required documents are uploaded. Click "Submit for AI assessment" on the claim page.');
      break;
    }
    case 'SUBMITTED':
      if (c.aiDecision === 'ELIGIBLE') steps.push('Nothing to do now. The claims team will review it and decide; you will get a notification.');
      else {
        for (const i of unfixable) steps.push(`${i.check}: ${i.detail} This cannot be fixed by editing the claim; the claims team makes the final decision.`);
        for (const i of fixable) steps.push(`${i.check}: ${i.detail}`);
        if (fixable.length && canReopen) steps.push(`To fix it, open the claim and click "Go back and edit" (you can do this until the claims team starts the review; ${MAX_REOPENS - c.reopenCount} of ${MAX_REOPENS} left), correct the details or documents, then submit again.`);
        if (!fails.length) steps.push('The claims team will review it and decide; you will get a notification.');
      }
      break;
    case 'UNDER_REVIEW':
      steps.push('The claims team is reviewing it now. Nothing to do; you will get a notification with the decision.');
      break;
    case 'REJECTED':
      if (c.rejectionReason) steps.push(`Reason from the claims team: ${c.rejectionReason}`);
      if (canReopen) steps.push(`Open the claim and click "Fix and resubmit" (${MAX_REOPENS - c.reopenCount} of ${MAX_REOPENS} left), change what the reason says, upload the right documents and submit again.`);
      else steps.push(`This claim was already reopened ${MAX_REOPENS} times, so it cannot be reopened again. Contact support if you think the decision is wrong.`);
      break;
    case 'APPROVED':
      steps.push(`Approved${c.approvedAmount ? ` for ${inr(c.approvedAmount)}` : ''}. The payment goes to your bank account; nothing else to do.`);
      break;
    default:
      break;
  }
  return { steps, actions: [link] };
}

export function kycAdvice(account) {
  const s = account?.kycStatus;
  if (s === 'VERIFIED') return { steps: ['Your KYC is verified. You can buy policies and file claims.'], actions: [] };
  const what = {
    NOT_STARTED: 'You have not started KYC. Upload a photo ID (Aadhaar, PAN, passport, voter ID or driving licence) and an address proof.',
    PENDING: 'Your KYC is incomplete. Upload the remaining documents listed on the KYC page.',
    AWAITING_APPROVAL: 'Your documents passed the checks and are waiting for the KYC team to approve them. Nothing to do; you will get a notification.',
    MANUAL_REVIEW: 'Some automatic checks did not pass. Check that the name and date of birth match your profile and the photo is clear, then upload again if needed.',
    REJECTED: 'Your KYC was rejected. Read the reason on the KYC page and upload new, clear documents.',
  }[s] || 'Complete KYC on the KYC page.';
  return { steps: [what, 'Claims can only be filed after KYC is verified.'], actions: [{ label: 'Open KYC', to: '/kyc' }] };
}

export function policyAdvice(p) {
  if (p.status === 'PENDING_PAYMENT') return { steps: ['This policy is waiting for payment. Complete the payment to activate the cover.'], actions: [{ label: 'Go to My Policies', to: '/my-policies' }] };
  if (p.status === 'EXPIRED') return { steps: ['This policy has expired. Buy a new plan to stay covered.'], actions: [{ label: 'See health plans', to: '/' }] };
  return { steps: [], actions: [{ label: 'My Policies', to: '/my-policies' }] };
}

// ---------------------------------------------------------------- plain-text answers (rule-based planner)
export const describePolicy = (p) => `${p.policyNumber || 'Policy (number after payment)'} - ${p.plan}, ${words(p.status)}, sum insured ${inr(p.sumInsured)}, cover ${p.coverFrom} to ${p.coverTo}${p.addOns.length ? `, add-ons: ${p.addOns.join(', ')}` : ''}.`;
export const describeClaimLine = (c) => `${c.claimNumber} - ${words(c.type)} ${inr(c.amount)}, incident ${c.incidentDate}, ${words(c.status)}${c.aiDecision ? `, AI check: ${words(c.aiDecision)}` : ''}.`;

export function describeClaim(c) {
  const lines = [`${c.claimNumber}: ${words(c.type)} claim of ${inr(c.amount)}, incident ${c.incidentDate}, policy ${c.policyNumber || '-'}.`];
  lines.push(`Status: ${words(c.status)}.${c.aiDecision ? ` AI check: ${words(c.aiDecision)}${c.payable ? `, estimated payable ${inr(c.payable)}` : ''}.` : ''}`);
  const warns = c.issues.filter((i) => i.status === 'WARN');
  if (warns.length && c.status !== 'DOCUMENTS_PENDING') lines.push(`Notes: ${warns.map((i) => `${i.check} - ${i.detail}`).join(' ')}`);
  const advice = claimAdvice(c);
  if (advice.steps.length) lines.push(`What to do:\n${advice.steps.map((s) => `- ${s}`).join('\n')}`);
  return lines.join('\n');
}

/** Claims that need the customer's attention, most urgent first. */
export function claimsNeedingAction(claims) {
  const rank = (c) => (c.status === 'REJECTED' ? 0 : c.status === 'DOCUMENTS_PENDING' ? 1 : c.status === 'SUBMITTED' && c.aiDecision && c.aiDecision !== 'ELIGIBLE' ? 2 : 9);
  return claims.filter((c) => rank(c) < 9).sort((a, b) => rank(a) - rank(b));
}
