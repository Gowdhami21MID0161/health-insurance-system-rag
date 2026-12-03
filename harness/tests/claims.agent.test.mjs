// AI claim agent verification: BR-22 required documents, BR-23 upload rules + analysis + masking,
// BR-24 deterministic assessment with the language model unable to change the decision. No DB, no network.
import './setup.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { requiredDocumentsFor, missingDocuments, REQUIREMENTS, DOCUMENT_TYPES } from '../../services/claims-service/src/domain/requiredDocuments.js';
import { documentUploadViolation, detectContentType, maskIdentifiers, sanitizeFileName, MAX_DOCUMENTS_PER_CLAIM } from '../../services/claims-service/src/domain/documentRules.js';
import { analyzeText, extractFields, parseDate } from '../../services/claims-service/src/domain/documentExtractor.js';
import { assessClaim, precheck, namesMatch } from '../../services/claims-service/src/domain/assessment.js';
import { runAssessment } from '../../services/claims-service/src/ai/claimAssessor.js';

const NOW = new Date('2026-12-03T10:00:00Z');
const customer = { name: 'Ravi Kumar', dateOfBirth: '1990-05-15', phone: '9876543210', status: 'ACTIVE', kycStatus: 'VERIFIED' };
const purchase = (o = {}) => ({
  id: 'p1', userId: 'u1', status: 'ACTIVE', category: 'INDIVIDUAL', policyName: 'Health Secure Individual', policyNumber: 'POL-IN-2026-00000001',
  sumInsured: 500000, startDate: '2026-06-01T00:00:00Z', endDate: '2027-05-31T00:00:00Z', addOns: [], insuredAge: 36, ...o,
});
const doc = (documentType, fields = {}, extra = {}) => ({ id: documentType, documentType, fileName: `${documentType}.pdf`, analysis: { status: 'ANALYZED', detectedType: documentType, typeMatches: true, fields, redFlags: [], ...extra } });
const hospitalDocs = (o = {}) => [
  doc('ID_PROOF', { patientName: 'Ravi Kumar', dateOfBirth: '1990-05-15' }),
  doc('DISCHARGE_SUMMARY', { patientName: 'Ravi Kumar', admissionDate: '2026-11-28', dischargeDate: '2026-12-01', diagnosis: o.diagnosis || 'Fracture of right wrist after road traffic accident', accident: o.accident ?? true }),
  doc('HOSPITAL_BILL', { patientName: 'Ravi Kumar', billTotal: o.billTotal ?? 48500 }),
];
const claim = (o = {}) => ({ claimType: 'HOSPITALIZATION', incidentDate: '2026-11-28', amount: 48500, description: 'Admitted after a road accident with a wrist fracture.', supportingDocuments: hospitalDocs(o), ...o });
const ids = (r) => Object.fromEntries(r.checks.map((c) => [c.id, c.status]));

// ------------------------------------------------------------------ BR-22
test('BR-22 every claim type requires photo ID plus its own documents', () => {
  for (const [type, list] of Object.entries(REQUIREMENTS)) {
    assert.ok(list.some((d) => d.type === 'ID_PROOF' && d.required), `${type} requires ID proof`);
    for (const d of list) assert.ok(DOCUMENT_TYPES[d.type], `${type}: unknown document type ${d.type}`);
  }
  assert.deepEqual(missingDocuments('HOSPITALIZATION', []), ['ID_PROOF', 'DISCHARGE_SUMMARY', 'HOSPITAL_BILL']);
  assert.deepEqual(missingDocuments('HOSPITALIZATION', ['ID_PROOF', 'HOSPITAL_BILL']), ['DISCHARGE_SUMMARY']);
  assert.deepEqual(missingDocuments('CRITICAL_ILLNESS', ['ID_PROOF']), ['DIAGNOSTIC_REPORT', 'DOCTOR_CERTIFICATE']);
  const list = requiredDocumentsFor('AMBULANCE', ['ID_PROOF']);
  assert.equal(list.find((d) => d.type === 'ID_PROOF').uploaded, true);
  assert.ok(list.every((d) => d.label && d.hint));
  // the assessment refuses to pass while documents are missing
  const r = assessClaim({ customer, purchase: purchase(), claim: claim({ supportingDocuments: hospitalDocs().slice(0, 1) }), now: NOW });
  assert.equal(r.decision, 'NEEDS_MORE_INFO');
  assert.deepEqual(r.missingDocuments, ['DISCHARGE_SUMMARY', 'HOSPITAL_BILL']);
});

// ------------------------------------------------------------------ BR-23
test('BR-23 uploads: owner only, DOCUMENTS_PENDING only, real PDF/JPEG/PNG, size and count limits', () => {
  const pdf = Buffer.from('%PDF-1.7 body');
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2]);
  assert.equal(detectContentType(pdf), 'application/pdf');
  assert.equal(detectContentType(jpg), 'image/jpeg');
  assert.equal(detectContentType(png), 'image/png');
  assert.equal(detectContentType(Buffer.from('MZ\x90\x00 exe')), null);
  const c = { userId: 'u1', status: 'DOCUMENTS_PENDING', supportingDocuments: [] };
  const file = (over = {}) => ({ buffer: pdf, size: pdf.length, originalname: 'bill.pdf', ...over });
  const ok = { claim: c, userId: 'u1', file: file(), documentType: 'HOSPITAL_BILL' };
  assert.equal(documentUploadViolation(ok), null);
  assert.equal(documentUploadViolation({ ...ok, file: file({ buffer: jpg, originalname: 'scan.JPG' }) }), null);
  assert.equal(documentUploadViolation({ ...ok, userId: 'u2' }).status, 404, 'other customers cannot see the claim');
  assert.equal(documentUploadViolation({ ...ok, claim: { ...c, status: 'SUBMITTED' } }).rule, 'BR-23');
  assert.equal(documentUploadViolation({ ...ok, file: file({ buffer: Buffer.from('not a pdf at all') }) }).rule, 'BR-23', 'content is checked, not the name');
  assert.equal(documentUploadViolation({ ...ok, file: file({ originalname: 'bill.exe' }) }).rule, 'BR-23', 'name must match the content');
  assert.equal(documentUploadViolation({ ...ok, file: file({ size: 11 * 1048576 }) }).status, 413);
  assert.equal(documentUploadViolation({ ...ok, documentType: 'SELFIE' }).status, 400);
  assert.equal(documentUploadViolation({ ...ok, claim: { ...c, supportingDocuments: Array(MAX_DOCUMENTS_PER_CLAIM).fill({}) } }).rule, 'BR-23');
  assert.equal(sanitizeFileName('../../etc/passwd/bill<1>.pdf'), 'bill_1_.pdf');
});

test('BR-23 ID numbers are masked to the last 4 characters', () => {
  const masked = maskIdentifiers('Aadhaar No: 2345 6789 1234, PAN ABCDE1234F, passport K1234567, a/c 123456789012345');
  assert.ok(!/2345 6789|ABCDE|K123/.test(masked), masked);
  assert.match(masked, /XXXXXXXX1234/);
  assert.match(masked, /XXXXXX234F/);
  assert.match(masked, /XXXX4567/);
  const f = extractFields('Name: Ravi Kumar\nAadhaar No: 2345 6789 1234');
  assert.equal(f.idNumber, 'XXXXXXXX1234');
});

test('BR-23 analysis turns document text into structured, typed data', () => {
  assert.equal(parseDate('02/12/2026'), '2026-12-02', 'Indian day/month/year');
  assert.equal(parseDate('2 Dec 2026'), '2026-12-02');
  assert.equal(parseDate('31/13/2026'), null);
  const summary = analyzeText([
    'Sunrise Multispeciality Hospital - Discharge Summary', 'Patient Name: Mr. Ravi Kumar', 'Date of Admission: 28/11/2026',
    'Date of Discharge: 01/12/2026', 'Treating Doctor: Dr. Meera Iyer', 'Final Diagnosis: Fracture of radius after road traffic accident',
    'Procedure Performed: ORIF with plate', 'Condition at Discharge: Stable',
  ].join('\n'), 'DISCHARGE_SUMMARY');
  assert.equal(summary.status, 'ANALYZED');
  assert.equal(summary.detectedType, 'DISCHARGE_SUMMARY');
  assert.equal(summary.fields.patientName, 'Ravi Kumar');
  assert.equal(summary.fields.admissionDate, '2026-11-28');
  assert.equal(summary.fields.dischargeDate, '2026-12-01');
  assert.equal(summary.fields.hospitalName, 'Sunrise Multispeciality Hospital');
  assert.equal(summary.fields.accident, true);
  const bill = analyzeText('City Hospital Final Bill\nBill No: 77\nPatient Name: Ravi Kumar\nRoom charges 9,000\nTotal 9,000\nGrand Total (Rs) 48,500\nNet Payable (Rs) 48,500', 'DISCHARGE_SUMMARY');
  assert.equal(bill.detectedType, 'HOSPITAL_BILL');
  assert.equal(bill.typeMatches, false, 'a bill uploaded as a discharge summary is detected');
  assert.equal(bill.fields.billTotal, 48500);
  assert.equal(analyzeText('   ', 'ID_PROOF').status, 'NEEDS_MANUAL_REVIEW', 'scanned images without text go to manual review');
  assert.deepEqual(analyzeText('Diagnosis: nasal hump\nProcedure: cosmetic rhinoplasty at City Hospital', 'DISCHARGE_SUMMARY').redFlags, ['Mentions cosmetic']);
});

// ------------------------------------------------------------------ BR-24
test('BR-24 an accident claim with matching documents is ELIGIBLE for the billed amount', () => {
  const r = assessClaim({ customer, purchase: purchase({ startDate: '2026-11-25T00:00:00Z' }), claim: claim(), now: NOW });
  assert.equal(r.decision, 'ELIGIBLE');
  assert.equal(r.recommendedAmount, 48500);
  const c = ids(r);
  assert.equal(c.WAITING_PERIOD, 'PASS', 'accidents have no waiting period even 3 days into the policy');
  assert.equal(c.IDENTITY, 'PASS');
  assert.equal(c.BILL_AMOUNT, 'PASS');
  assert.equal(c.EXCLUSIONS, 'PASS');
});

test('BR-24 permanent exclusions, waiting periods, plan cover and identity make a claim NOT_ELIGIBLE', () => {
  const cosmetic = assessClaim({ customer, purchase: purchase(), claim: claim({ diagnosis: 'Cosmetic rhinoplasty', accident: false, description: 'Elective cosmetic nose surgery at my request.' }), now: NOW });
  assert.equal(cosmetic.decision, 'NOT_ELIGIBLE');
  assert.equal(ids(cosmetic).EXCLUSIONS, 'FAIL');
  assert.equal(cosmetic.recommendedAmount, 0);

  const early = assessClaim({ customer, purchase: purchase({ startDate: '2026-11-10T00:00:00Z' }), claim: claim({ diagnosis: 'Dengue fever', accident: false, description: 'Admitted with high fever, diagnosed dengue.' }), now: NOW });
  assert.equal(ids(early).WAITING_PERIOD, 'FAIL', 'illness 18 days into the policy');
  assert.equal(early.decision, 'NOT_ELIGIBLE');

  const hernia = assessClaim({ customer, purchase: purchase(), claim: claim({ diagnosis: 'Inguinal hernia repair', accident: false, description: 'Planned hernia surgery at the hospital.' }), now: NOW });
  assert.equal(ids(hernia).SPECIFIC_ILLNESS, 'FAIL', '2-year waiting period for hernia');

  const maternity = assessClaim({ customer, purchase: purchase(), claim: claim({ claimType: 'MATERNITY', diagnosis: 'Normal delivery', accident: false, description: 'Normal delivery of a baby girl at the hospital.' }), now: NOW });
  assert.equal(ids(maternity).PLAN_COVER, 'FAIL', 'maternity needs Family Floater + Maternity add-on');

  const someoneElse = assessClaim({ customer, purchase: purchase(), claim: claim({ supportingDocuments: hospitalDocs().map((d) => ({ ...d, analysis: { ...d.analysis, fields: { ...d.analysis.fields, patientName: 'Suresh Patel' } } })) }), now: NOW });
  assert.equal(ids(someoneElse).IDENTITY, 'FAIL', 'individual policy: documents must be the insured person');
  assert.equal(namesMatch('Mr Ravi K', 'Ravi Kumar'), true);
  assert.equal(namesMatch('Suresh Patel', 'Ravi Kumar'), false);

  const late = assessClaim({ customer, purchase: purchase({ endDate: '2026-11-01T00:00:00Z' }), claim: claim(), now: NOW });
  assert.equal(ids(late).COVERAGE_PERIOD, 'FAIL');
});

test('BR-24 payable amount: bill cap, senior co-payment, top-up deductible, critical illness survival', () => {
  const short = assessClaim({ customer, purchase: purchase(), claim: claim({ amount: 60000, billTotal: 20000 }), now: NOW });
  assert.equal(short.decision, 'ELIGIBLE');
  assert.equal(short.recommendedAmount, 20000, 'limited to the bills');
  assert.equal(ids(short).BILL_AMOUNT, 'WARN');

  const senior = assessClaim({ customer, purchase: purchase({ category: 'SENIOR_CITIZEN', policyName: 'Senior Citizen Care' }), claim: claim(), now: NOW });
  assert.equal(senior.recommendedAmount, 38800, '20% co-payment');
  const waived = assessClaim({ customer, purchase: purchase({ category: 'SENIOR_CITIZEN', addOns: ['CO_PAY_WAIVER'] }), claim: claim(), now: NOW });
  assert.equal(waived.recommendedAmount, 48500);

  const topUpSmall = assessClaim({ customer, purchase: purchase({ category: 'TOP_UP', policyName: 'Super Top-Up' }), claim: claim(), now: NOW });
  assert.equal(topUpSmall.decision, 'NOT_ELIGIBLE', 'below the Rs 3 lakh deductible');
  const topUpBig = assessClaim({ customer, purchase: purchase({ category: 'TOP_UP', policyName: 'Super Top-Up' }), claim: claim({ amount: 450000, billTotal: 450000, supportingDocuments: [...hospitalDocs({ billTotal: 450000 }), doc('DIAGNOSTIC_REPORT', { patientName: 'Ravi Kumar' })] }), now: NOW }); // BR-27 tier 2 needs an investigation report
  assert.equal(topUpBig.recommendedAmount, 150000);

  const ciDocs = [doc('ID_PROOF', { patientName: 'Ravi Kumar' }), doc('DIAGNOSTIC_REPORT', { patientName: 'Ravi Kumar', diagnosis: 'Carcinoma breast', diagnosisDate: '2026-11-20' }), doc('DOCTOR_CERTIFICATE', { patientName: 'Ravi Kumar' })];
  const ciClaim = { claimType: 'CRITICAL_ILLNESS', incidentDate: '2026-11-20', amount: 500000, description: 'Diagnosed with cancer, claiming the lump sum.', supportingDocuments: ciDocs };
  const ci = assessClaim({ customer, purchase: purchase({ category: 'CRITICAL_ILLNESS', policyName: 'Critical Illness Shield', startDate: '2026-01-01T00:00:00Z' }), claim: ciClaim, now: NOW });
  assert.equal(ci.decision, 'NEEDS_MORE_INFO', 'only 13 days since diagnosis; 30-day survival period');
  const ciLater = assessClaim({ customer, purchase: purchase({ category: 'CRITICAL_ILLNESS', policyName: 'Critical Illness Shield', startDate: '2026-01-01T00:00:00Z' }), claim: ciClaim, now: new Date('2026-12-25T00:00:00Z') });
  assert.equal(ciLater.decision, 'ELIGIBLE');
  assert.equal(ciLater.recommendedAmount, 500000, 'lump sum = sum insured');

  const remaining = assessClaim({ customer, purchase: purchase(), claim: claim(), approvedTotal: 480000, now: NOW });
  assert.equal(ids(remaining).SUM_INSURED, 'FAIL');
});

test('BR-24 the language model explains but can never change the decision or amount', async () => {
  const llm = { name: 'fake', async json() { return { decision: 'ELIGIBLE', recommendedAmount: 999999, summary: 'Explained [1].', concerns: ['Check the implant cost'] }; } };
  const evidence = async () => [{ n: 1, fileName: 'CoverageRules.pdf', pageNumber: 1, section: 'Exclusions', snippet: 'Cosmetic surgery is excluded.' }];
  const out = await runAssessment({ customer, purchase: purchase(), claim: claim({ diagnosis: 'Cosmetic rhinoplasty', accident: false, description: 'Elective cosmetic nose surgery.' }), approvedTotal: 0, llm, now: NOW, evidenceFn: evidence });
  assert.equal(out.decision, 'NOT_ELIGIBLE');
  assert.equal(out.recommendedAmount, 0);
  assert.equal(out.summary, 'Explained [1].');
  assert.deepEqual(out.concerns, ['Check the implant cost']);
  assert.equal(out.policyEvidence[0].fileName, 'CoverageRules.pdf');
  assert.equal(out.engine, 'rules + fake');

  const broken = { name: 'broken', async json() { throw new Error('timeout'); } };
  const fallback = await runAssessment({ customer, purchase: purchase(), claim: claim(), approvedTotal: 0, llm: broken, now: NOW, evidenceFn: async () => [] });
  assert.equal(fallback.decision, 'ELIGIBLE');
  assert.equal(fallback.engine, 'rules', 'model failure falls back to the rule summary');
  assert.match(fallback.summary, /meets the policy conditions/);
});

test('BR-24 pre-check reviews the customer and policy before a claim is filed', () => {
  const p = precheck({ customer, purchase: purchase(), claimType: 'HOSPITALIZATION', now: NOW });
  assert.equal(p.eligibleToFile, true);
  assert.equal(p.policy.remainingSumInsured, 500000);
  assert.deepEqual(p.requiredDocuments.filter((d) => d.required).map((d) => d.type), ['ID_PROOF', 'DISCHARGE_SUMMARY', 'HOSPITAL_BILL']);
  assert.match(p.agentMessage, /discharge summary/);
  const pending = precheck({ customer: { ...customer, phone: '' }, purchase: purchase({ status: 'PENDING_PAYMENT' }), claimType: 'OPD', now: NOW });
  assert.equal(pending.eligibleToFile, false);
  assert.deepEqual(pending.customer.missingProfileFields, ['phone']);
  assert.equal(ids(pending).PLAN_COVER, 'FAIL', 'OPD needs the OPD add-on');
});
