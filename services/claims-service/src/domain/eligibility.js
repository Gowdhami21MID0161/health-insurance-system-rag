// BR-10 claim eligibility, BR-11 claim limit. Pure.
const day = (d) => new Date(new Date(d).toISOString().slice(0, 10));

export function claimViolation({ purchase, userId, incidentDate, amount, approvedTotal = 0, now = new Date() }) {
  if (!purchase || String(purchase.userId) !== String(userId)) return { status: 404, message: 'Policy purchase not found' };
  if (purchase.status !== 'ACTIVE') return { rule: 'BR-10', message: 'Claims can only be raised on an active policy' };
  const incident = day(incidentDate);
  if (incident > day(now)) return { rule: 'BR-10', message: 'Incident date cannot be in the future' };
  if (incident < day(purchase.startDate) || incident > day(purchase.endDate)) {
    return { rule: 'BR-10', message: 'Incident date is outside the policy coverage period' };
  }
  const remaining = purchase.sumInsured - approvedTotal;
  if (amount > remaining) {
    return { rule: 'BR-11', message: `Claim amount exceeds remaining sum insured (${remaining})` };
  }
  return null;
}

export function claimNumber(seq, now = new Date()) {
  return `CLM-${now.getUTCFullYear()}-${String(seq).padStart(6, '0')}`;
}

// BR-10 on documents: the treatment date printed on a document must fall inside the coverage period.
const DOC_DATE_FIELDS = [['admissionDate', 'admitted'], ['diagnosisDate', 'diagnosed']];
const ymd = (d) => day(d).toISOString().slice(0, 10);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dmy = (d) => { const [y, m, dd] = ymd(d).split('-'); return `${dd} ${MONTHS[Number(m) - 1]} ${y}`; }; // e.g. 05 Dec 2026 - no day/month confusion

/** The coverage problem of one analysed document, or null. */
export function documentCoverageIssue({ doc, purchase, now = new Date() }) {
  const fields = doc?.analysis?.fields || {};
  if (!purchase?.startDate || !purchase?.endDate) return null;
  for (const [field, verb] of DOC_DATE_FIELDS) {
    const v = fields[field];
    if (!v || Number.isNaN(new Date(v).getTime())) continue;
    const d = day(v);
    const period = `Your cover: ${dmy(purchase.startDate)} to ${dmy(purchase.endDate)}.`;
    if (d > day(now)) return `${doc.fileName}: ${verb} ${dmy(v)}, which is in the future. ${period}`;
    if (d < day(purchase.startDate)) return `${doc.fileName}: ${verb} ${dmy(v)}, before your cover started on ${dmy(purchase.startDate)}. ${period} Upload documents for treatment on or after ${dmy(purchase.startDate)}.`;
    if (d > day(purchase.endDate)) return `${doc.fileName}: ${verb} ${dmy(v)}, after your cover ended on ${dmy(purchase.endDate)}. ${period}`;
  }
  return null;
}

/** All documents of a claim whose treatment date is outside the coverage period. */
export function documentCoverageIssues({ docs = [], purchase, now = new Date() }) {
  return docs.map((doc) => ({ docId: doc.id, message: documentCoverageIssue({ doc, purchase, now }) })).filter((x) => x.message);
}
