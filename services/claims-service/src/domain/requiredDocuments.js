// BR-22 required claim documents per claim type. Pure.
// Mirrors section 4 "Documents Required" of the Claims Guide in the knowledge base.

export const DOCUMENT_TYPES = Object.freeze({
  ID_PROOF: { label: 'Photo ID proof', hint: 'Aadhaar, PAN, passport or driving licence of the patient' },
  DISCHARGE_SUMMARY: { label: 'Discharge summary', hint: 'Issued by the hospital at discharge: diagnosis, treatment, admission and discharge dates' },
  HOSPITAL_BILL: { label: 'Final hospital bill', hint: 'Final bill / invoice with itemised break-up and the total amount' },
  PAYMENT_RECEIPT: { label: 'Payment receipts', hint: 'Receipts for amounts you paid to the hospital' },
  PRESCRIPTION: { label: 'Doctor prescription', hint: 'Prescriptions and consultation notes' },
  DIAGNOSTIC_REPORT: { label: 'Diagnosis / investigation reports', hint: 'Lab, imaging or histopathology reports confirming the diagnosis' },
  PHARMACY_BILL: { label: 'Pharmacy bills', hint: 'Bills for medicines bought outside the hospital' },
  DOCTOR_CERTIFICATE: { label: "Specialist doctor's certificate", hint: 'Certificate from the treating specialist confirming the diagnosis and its date' },
  AMBULANCE_BILL: { label: 'Ambulance bill', hint: 'Bill or receipt from the ambulance provider' },
  FIR_MLC: { label: 'FIR / medico-legal certificate', hint: 'For accidents, if a police report or MLC was made' },
  CANCELLED_CHEQUE: { label: 'Cancelled cheque', hint: 'For the bank transfer of the settlement' },
  OTHER: { label: 'Other document', hint: 'Anything else that supports the claim' },
});

const R = (type) => ({ type, required: true });
const O = (type) => ({ type, required: false });

/** Required (R) and recommended (O) documents for every claim type. ID proof is always required. */
export const REQUIREMENTS = Object.freeze({
  HOSPITALIZATION: [R('ID_PROOF'), R('DISCHARGE_SUMMARY'), R('HOSPITAL_BILL'), O('PAYMENT_RECEIPT'), O('DIAGNOSTIC_REPORT'), O('PRESCRIPTION'), O('PHARMACY_BILL'), O('FIR_MLC'), O('CANCELLED_CHEQUE')],
  DAY_CARE: [R('ID_PROOF'), R('DISCHARGE_SUMMARY'), R('HOSPITAL_BILL'), O('PAYMENT_RECEIPT'), O('DIAGNOSTIC_REPORT'), O('CANCELLED_CHEQUE')],
  PRE_POST_HOSPITALIZATION: [R('ID_PROOF'), R('PRESCRIPTION'), R('HOSPITAL_BILL'), O('PHARMACY_BILL'), O('DIAGNOSTIC_REPORT'), O('DISCHARGE_SUMMARY'), O('CANCELLED_CHEQUE')],
  MATERNITY: [R('ID_PROOF'), R('DISCHARGE_SUMMARY'), R('HOSPITAL_BILL'), O('PAYMENT_RECEIPT'), O('DIAGNOSTIC_REPORT'), O('CANCELLED_CHEQUE')],
  CRITICAL_ILLNESS: [R('ID_PROOF'), R('DIAGNOSTIC_REPORT'), R('DOCTOR_CERTIFICATE'), O('DISCHARGE_SUMMARY'), O('CANCELLED_CHEQUE')],
  OPD: [R('ID_PROOF'), R('PRESCRIPTION'), R('HOSPITAL_BILL'), O('PHARMACY_BILL'), O('DIAGNOSTIC_REPORT')],
  AMBULANCE: [R('ID_PROOF'), R('AMBULANCE_BILL'), R('DISCHARGE_SUMMARY'), O('PAYMENT_RECEIPT')],
  OTHER: [R('ID_PROOF'), R('HOSPITAL_BILL'), O('PRESCRIPTION'), O('DIAGNOSTIC_REPORT')],
});

// BR-27 claim amount tiers: bigger claims need a higher review level and extra evidence.
export const AMOUNT_TIERS = Object.freeze([
  { level: 1, max: 100_000, label: 'Tier 1 (up to Rs 1,00,000)', reviewLevel: 'Standard review', extra: [] },
  { level: 2, max: 500_000, label: 'Tier 2 (Rs 1,00,001 - Rs 5,00,000)', reviewLevel: 'Senior claims review', extra: ['DIAGNOSTIC_REPORT'] },
  { level: 3, max: Infinity, label: 'Tier 3 (above Rs 5,00,000)', reviewLevel: 'Medical board review', extra: ['DIAGNOSTIC_REPORT', 'DOCTOR_CERTIFICATE', 'CANCELLED_CHEQUE'] },
]);

export function amountTier(amount) {
  const t = AMOUNT_TIERS.find((x) => Number(amount || 0) <= x.max);
  return { level: t.level, label: t.label, reviewLevel: t.reviewLevel, extraDocuments: t.extra };
}

/** Checklist for a claim type (and amount, BR-27), marking which types are already uploaded. */
export function requiredDocumentsFor(claimType, uploadedTypes = [], amount = 0) {
  const have = new Set(uploadedTypes);
  const extra = new Set(amountTier(amount).extraDocuments);
  const base = REQUIREMENTS[claimType] || REQUIREMENTS.OTHER;
  const list = base.map(({ type, required }) => ({ type, required: required || extra.has(type) }));
  for (const type of extra) if (!list.some((d) => d.type === type)) list.push({ type, required: true });
  return list.map(({ type, required }) => ({
    type, required, uploaded: have.has(type), label: DOCUMENT_TYPES[type].label, hint: DOCUMENT_TYPES[type].hint,
  }));
}

/** BR-22 / BR-27: required document types still missing. */
export function missingDocuments(claimType, uploadedTypes = [], amount = 0) {
  return requiredDocumentsFor(claimType, uploadedTypes, amount).filter((d) => d.required && !d.uploaded).map((d) => d.type);
}
