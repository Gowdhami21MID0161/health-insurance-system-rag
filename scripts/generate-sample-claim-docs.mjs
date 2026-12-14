#!/usr/bin/env node
// Generates realistic, FICTITIOUS test PDFs for the KYC verifier and for every claim type of the AI claim agent.
//
//   npm run claims:samples
//   npm run claims:samples -- --name "Asha Rao" --dob 21/08/1988   -> must match YOUR account name and date of birth
//   npm run claims:samples -- --days-ago 3                         -> admitted 3 days ago, discharged today (default 0)
//
// Output: docs/sample-claim-documents/
//   kyc/            identity and address documents (+ kyc/invalid/ which must FAIL verification)
//   <scenario>/     one folder per claim scenario; files are named "<n>-<upload slot>.pdf"
//   README.md       what to enter and upload for each scenario, and the expected outcome
//
// Every ID number, hospital, doctor, bank and address is fictitious. Text is kept to one "Label: value" per line
// so that the rule-based extractor (services/claims-service/src/domain/documentExtractor.js) can read it.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT = path.join(ROOT, 'docs', 'sample-claim-documents');

// ---------------------------------------------------------------- CLI
const arg = (flag) => {
  const i = process.argv.indexOf(flag);
  return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : null;
};
const NAME = (arg('--name') || 'Ravi Kumar').trim().replace(/\s+/g, ' ');
const DOB = arg('--dob') || '15/05/1990';
const GENDER_ARG = (arg('--gender') || 'male').trim().toLowerCase();
const GENDERS = { male: ['Male', 'M'], m: ['Male', 'M'], female: ['Female', 'F'], f: ['Female', 'F'], other: ['Transgender', 'T'], t: ['Transgender', 'T'], transgender: ['Transgender', 'T'] };
if (!GENDERS[GENDER_ARG]) {
  console.error(`--gender must be male, female or other (got "${GENDER_ARG}")`);
  process.exit(1);
}
const [GENDER, SEX] = GENDERS[GENDER_ARG];
const AGO = Math.max(0, Number(arg('--days-ago')) || 0);
if (!/^\d{2}\/\d{2}\/\d{4}$/.test(DOB)) {
  console.error(`--dob must be DD/MM/YYYY (got "${DOB}")`);
  process.exit(1);
}
const SURNAME = NAME.split(' ').at(-1);
const FIRST = NAME.split(' ')[0];

// ---------------------------------------------------------------- helpers
const day = (offset) => {
  const d = new Date(Date.now() + offset * 86_400_000);
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};
const inr = (n) => n.toLocaleString('en-IN');
const AGE = (() => {
  const [d, m, y] = DOB.split('/').map(Number);
  const now = new Date();
  return now.getFullYear() - y - ((now.getMonth() + 1 < m || (now.getMonth() + 1 === m && now.getDate() < d)) ? 1 : 0);
})();
const ADMIT = day(-AGO);
const DISCHARGE = day(0);
const TODAY = day(0);
const seq = (() => { let n = 41230; return () => String(n += 137); })();

// ---- Verhoeff checksum (used by UIDAI for Aadhaar numbers)
const VD = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 2, 3, 4, 0, 6, 7, 8, 9, 5], [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7], [4, 0, 1, 2, 3, 9, 5, 6, 7, 8], [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2], [7, 6, 5, 9, 8, 2, 1, 0, 4, 3], [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VP = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], [1, 5, 7, 6, 2, 8, 3, 0, 9, 4], [5, 8, 0, 3, 7, 9, 6, 1, 4, 2],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7], [9, 4, 5, 3, 1, 2, 6, 8, 7, 0], [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5], [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];
const VINV = [0, 4, 3, 2, 1, 5, 6, 7, 8, 9];
const verhoeffCheckDigit = (base) => {
  let c = 0;
  [...String(base)].reverse().forEach((ch, i) => { c = VD[c][VP[(i + 1) % 8][Number(ch)]]; });
  return VINV[c];
};
const verhoeffValid = (num) => {
  let c = 0;
  [...String(num)].reverse().forEach((ch, i) => { c = VD[c][VP[i % 8][Number(ch)]]; });
  return c === 0;
};
const groupAadhaar = (n) => n.replace(/(\d{4})(\d{4})(\d{4})/, '$1 $2 $3');
const AADHAAR_URBAN = `23456789123${verhoeffCheckDigit('23456789123')}`;
const AADHAAR_RURAL = `34567891234${verhoeffCheckDigit('34567891234')}`;
const AADHAAR_BAD = (() => { // same base, a check digit that fails Verhoeff
  for (let d = 0; d < 10; d += 1) { const n = `23456789123${d}`; if (!verhoeffValid(n)) return n; }
  throw new Error('unreachable');
})();
if (!verhoeffValid(AADHAAR_URBAN) || !verhoeffValid(AADHAAR_RURAL) || verhoeffValid(AADHAAR_BAD)) throw new Error('Verhoeff self-check failed');
const PAN = `ABCP${SURNAME[0].toUpperCase()}1234L`;

const URBAN_ADDRESS = '12 MG Road, Indiranagar, Bengaluru, Karnataka - 560038';
const RURAL_ADDRESS = 'Door No 4-56, Village Kodihalli, Gram Panchayat Kodihalli, Taluk Kanakapura, District Ramanagara, Karnataka - 562117';
const BILL_ADDRESS = 'Flat 402, Prestige Towers, Whitefield, Bengaluru, Karnataka - 560066';

// ---------------------------------------------------------------- PDF writer
// lines: 'text' | '' (gap) | { h: 'Heading' } | { big: 'TEXT' } | { small: 'text' }
function pdf(file, title, lines, subtitle) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: title, Author: 'Sample generator (fictitious test data)' } });
  doc.pipe(fs.createWriteStream(file));
  doc.font('Helvetica-Bold').fontSize(15).text(title, { align: 'center' });
  if (subtitle) doc.font('Helvetica').fontSize(9).text(subtitle, { align: 'center' });
  doc.moveDown(0.3);
  doc.moveTo(50, doc.y).lineTo(545, doc.y).lineWidth(0.7).stroke();
  doc.moveDown(0.6);
  for (const l of lines) {
    if (l === '') doc.moveDown(0.5);
    else if (typeof l === 'string') {
      // Keep "Label: value" on ONE line where possible (shrink the font a little) so text extraction sees the whole value.
      doc.font('Helvetica').fontSize(10.5);
      const w = doc.widthOfString(l);
      const size = w > 495 ? Math.max(7, (10.5 * 495) / w - 0.1) : 10.5;
      doc.fontSize(size).text(l);
    }
    else if (l.h) doc.moveDown(0.3).font('Helvetica-Bold').fontSize(11).text(l.h);
    else if (l.big) doc.moveDown(0.4).font('Helvetica-Bold').fontSize(26).fillColor('#b00020').text(l.big, { align: 'center' }).fillColor('black').moveDown(0.4);
    else if (l.small) doc.font('Helvetica-Oblique').fontSize(8.5).fillColor('#555555').text(l.small).fillColor('black');
  }
  doc.moveDown(1.5).font('Helvetica-Oblique').fontSize(7.5).fillColor('#888888')
    .text('SAMPLE DOCUMENT - fictitious test data generated for the SecureLife claims demo. Not a real record.', { align: 'center' });
  doc.end();
}

// ---------------------------------------------------------------- hospitals and doctors (fictitious)
const H = {
  sunrise: { name: 'Sunrise Multispeciality Hospital', addr: '45 Residency Road, Bengaluru, Karnataka - 560025', code: 'SMH' },
  lakeview: { name: 'Lakeview General Hospital', addr: '18 Ulsoor Lake Road, Bengaluru, Karnataka - 560008', code: 'LGH' },
  greenfield: { name: 'Greenfield Medical Centre', addr: '7 Bannerghatta Road, Bengaluru, Karnataka - 560076', code: 'GMC' },
  nethra: { name: 'Nethra Eye Hospital', addr: '22 Jayanagar 4th Block, Bengaluru, Karnataka - 560011', code: 'NEH' },
  cauvery: { name: 'Cauvery Mother and Child Hospital', addr: '9 Koramangala 5th Block, Bengaluru, Karnataka - 560095', code: 'CMC' },
  hridaya: { name: 'Hridaya Heart Hospital', addr: '101 Old Airport Road, Bengaluru, Karnataka - 560017', code: 'HHH' },
  amrita: { name: 'Amrutha Cancer Care Hospital', addr: '3 Hosur Road, Bengaluru, Karnataka - 560029', code: 'ACC' },
  neuro: { name: 'Brindavan Neuro Sciences Hospital', addr: '56 Rajajinagar, Bengaluru, Karnataka - 560010', code: 'BNS' },
  trauma: { name: 'Metro Trauma and Orthopaedic Hospital', addr: '88 Tumkur Road, Bengaluru, Karnataka - 560022', code: 'MTO' },
  clinic: { name: 'Wellness Family Clinic', addr: '14 CMH Road, Indiranagar, Bengaluru, Karnataka - 560038', code: 'WFC' },
};

// ---------------------------------------------------------------- claim document builders
function aadhaar(file, { name = NAME, dob = DOB, gender = GENDER, number = AADHAAR_URBAN, address = URBAN_ADDRESS } = {}) {
  pdf(file, 'Aadhaar', [
    'Government of India',
    'Unique Identification Authority of India',
    '',
    `Name: ${name}`,
    `Date of Birth: ${dob}`,
    `Gender: ${gender}`,
    `Aadhaar No: ${groupAadhaar(number)}`,
    `Address: ${address}`,
    '',
    { small: 'Aadhaar is proof of identity, not of citizenship. Verify through online authentication.' },
  ], 'Government of India - Unique Identification Authority of India');
}

let lastDiagnosis = null; // the hospital bill repeats the diagnosis of the discharge summary in the same folder
function dischargeSummary(file, o) {
  const h = H[o.hospital];
  lastDiagnosis = o.diagnosis;
  pdf(file, `${h.name} - Discharge Summary`, [
    `${h.name}, ${h.addr}`,
    'Phone: 080-4123 4567',
    '',
    `Patient Name: ${NAME}`,
    `Age / Sex: ${AGE} / ${o.sex || SEX}`,
    `UHID: ${h.code}-2026-${seq()}`,
    `IP No: IP/${seq()}`,
    `Date of Admission: ${o.admit || ADMIT}`,
    `Date of Discharge: ${o.discharge || DISCHARGE}`,
    `Treating Doctor: ${o.doctor}`,
    '',
    `History: ${o.history}`,
    ...(o.findings ? [`Clinical Findings: ${o.findings}`] : []),
    ...(o.investigations ? [`Investigations: ${o.investigations}`] : []),
    `Final Diagnosis: ${o.diagnosis}`,
    `Procedure Performed: ${o.procedure}`,
    `Course in Hospital: ${o.course}`,
    `Condition at Discharge: ${o.condition || 'Stable'}`,
    `Advice on Discharge: ${o.advice}`,
    `Follow-up: ${o.followUp || 'Review in the out-patient department after 1 week.'}`,
    '',
    `Signature: ${o.doctor.replace(/\s*\(.*\)$/, '')}`,
  ], 'Discharge Summary');
}

function hospitalBill(file, o) {
  const h = H[o.hospital];
  const total = o.items.reduce((a, [, v]) => a + v, 0);
  pdf(file, `${h.name} - ${o.title || 'Final Bill'}`, [
    `${h.name}, ${h.addr}`,
    '',
    `Bill No: ${h.code}/${o.billPrefix || 'IP'}/2026/${seq()}`,
    `Bill Date: ${o.billDate || DISCHARGE}`,
    `Patient Name: ${NAME}`,
    `UHID: ${h.code}-2026-${seq()}`,
    ...(o.noStay ? [] : [`Date of Admission: ${o.admit || ADMIT}`, `Date of Discharge: ${o.discharge || DISCHARGE}`]),
    ...(o.extra || []),
    `Treating Doctor: ${o.doctor}`,
    ...((o.diagnosis || lastDiagnosis) ? [`Diagnosis: ${o.diagnosis || lastDiagnosis}`] : []),
    '',
    { h: 'Itemised break-up (Rs)' },
    ...o.items.map(([k, v], i) => `${i + 1}. ${k}: ${inr(v)}`),
    '',
    `Grand Total (Rs): ${inr(total)}`,
    'Advance / Deposit (Rs): 0',
    `Net Payable (Rs): ${inr(total)}`,
    '',
    o.footer || 'Paid in full by the patient. Received with thanks.',
    'Authorised Signatory - Billing Department',
  ], o.subtitle || 'Final Hospital Bill / Tax Invoice (In-patient)');
  return total;
}

function diagnosticReport(file, o) {
  const h = H[o.hospital];
  pdf(file, `${h.name} - ${o.dept}`, [
    `${h.name}, ${h.addr}`,
    '',
    `Patient Name: ${NAME}`,
    `Age / Sex: ${AGE} / ${o.sex || SEX}`,
    `Lab / Report No: ${h.code}/R/${seq()}`,
    `Referred by: ${o.referredBy}`,
    `Sample / Study Date: ${o.date || ADMIT}`,
    `Report Date: ${o.date || ADMIT}`,
    '',
    { h: o.title },
    ...o.lines,
    '',
    `Impression: ${o.impression}`,
    '',
    `Reported by: ${o.reportedBy}`,
  ], o.title);
}

function doctorCertificate(file, o) {
  const h = H[o.hospital];
  pdf(file, `${h.name} - Medical Certificate`, [
    `${h.name}, ${h.addr}`,
    '',
    `Date: ${TODAY}`,
    `Patient Name: ${NAME}`,
    `Age / Sex: ${AGE} / ${o.sex || SEX}`,
    `Diagnosis: ${o.diagnosis}`,
    `Date of Diagnosis: ${o.diagnosedOn || ADMIT}`,
    '',
    `This is to certify that ${NAME}, aged ${AGE} years, has been under my care at ${h.name}.`,
    ...o.body,
    '',
    `${o.doctor}, ${o.qualification}`,
    `Reg. No: KMC ${seq()}`,
  ], 'Medical Certificate from the Treating Specialist');
}

function cancelledCheque(file) {
  pdf(file, 'Indus Valley Bank Ltd', [
    'Branch: Indiranagar, Bengaluru, Karnataka - 560038',
    'IFSC: IVBL0004521',
    '',
    'Date: __ / __ / ____',
    'Pay: ______________________________ or Bearer',
    'Rupees: ______________________________',
    '',
    `Name: ${NAME.toUpperCase()}`,
    'A/c Holder: as above',
    'A/c No: 50100 4471 2290',
    'A/c Type: Savings Bank',
    '',
    { big: 'CANCELLED' },
    'Cheque No: 004512    MICR: 560211002',
  ], 'Cancelled cheque - for bank transfer of the claim settlement');
}

function prescription(file, o) {
  const h = H[o.hospital];
  pdf(file, `${h.name} - Prescription`, [
    `${h.name}, ${h.addr}`,
    `${o.doctor}, ${o.qualification}`,
    `Reg. No: KMC ${seq()}`,
    '',
    `Date: ${o.date || TODAY}`,
    `Patient Name: ${NAME}`,
    `Age / Sex: ${AGE} / ${o.sex || SEX}`,
    `Complaints: ${o.complaints}`,
    `Diagnosis: ${o.diagnosis}`,
    '',
    { h: 'Rx' },
    ...o.meds.map((m, i) => `${i + 1}. ${m}`),
    '',
    `Advice: ${o.advice}`,
    `Signature: ${o.doctor}`,
  ], 'Doctor Prescription / Consultation Note');
}

function pharmacyBill(file, o) {
  const total = o.items.reduce((a, [, , v]) => a + v, 0);
  pdf(file, 'Sri Sai Pharmacy - Chemist and Druggist', [
    '5 CMH Road, Indiranagar, Bengaluru, Karnataka - 560038',
    `Drug Licence No: KA-B20-${seq()} / KA-B21-${seq()}`,
    '',
    `Cash Memo No: SSP/2026/${seq()}`,
    `Date: ${o.date || TODAY}`,
    `Patient Name: ${NAME}`,
    `Prescribed by: ${o.doctor}`,
    '',
    { h: 'Items (Qty - Amount Rs)' },
    ...o.items.map(([k, q, v], i) => `${i + 1}. ${k} - Qty ${q}: ${inr(v)}`),
    '',
    `Net Amount (Rs): ${inr(total)}`,
    '',
    'Pharmacist: K. Lakshmi (Reg. Pharmacist)',
  ], 'Pharmacy cash memo');
  return total;
}

function ambulanceBill(file, o) {
  const total = o.items.reduce((a, [, v]) => a + v, 0);
  pdf(file, 'Lifeline Ambulance Services', [
    '27 Hebbal Ring Road, Bengaluru, Karnataka - 560024',
    'Phone: 1800-000-0000 (24x7 ambulance)',
    '',
    `Trip Sheet No: LAS/2026/${seq()}`,
    `Date of Transfer: ${o.date || ADMIT}`,
    `Patient Name: ${NAME}`,
    'Vehicle No: KA 05 AB 1234 (Basic Life Support ambulance)',
    `Pickup: ${o.pickup}`,
    `Drop: ${o.drop}`,
    `Distance: ${o.km} km`,
    `Reason: ${o.reason}`,
    '',
    { h: 'Charges (Rs)' },
    ...o.items.map(([k, v], i) => `${i + 1}. ${k}: ${inr(v)}`),
    '',
    `Total Amount (Rs): ${inr(total)}`,
    'Paid by the patient attendant in cash.',
    'Driver: Manjunath S    Paramedic: Joseph D',
  ], 'Road ambulance charges');
  return total;
}

// ---------------------------------------------------------------- KYC documents
function kyc() {
  const dir = path.join(OUT, 'kyc');
  const inv = path.join(dir, 'invalid');
  const files = [];
  const add = (rel, docType, expected, fn) => { fn(path.join(dir, rel)); files.push({ rel, docType, expected }); };

  add('aadhaar-card.pdf', 'Aadhaar (identity + address)', 'VERIFIED', (f) => aadhaar(f));
  add('aadhaar-card-rural.pdf', 'Aadhaar (identity + rural address)', 'VERIFIED', (f) => aadhaar(f, { number: AADHAAR_RURAL, address: RURAL_ADDRESS }));
  add('pan-card.pdf', 'PAN card (identity)', 'VERIFIED', (f) => pdf(f, 'Income Tax Department', [
    'Govt. of India',
    'Permanent Account Number Card',
    '',
    `Name: ${NAME.toUpperCase()}`,
    `Father's Name: SURESH ${SURNAME.toUpperCase()}`,
    `Date of Birth: ${DOB}`,
    `PAN: ${PAN}`,
    '',
    { small: 'Signature of the card holder' },
  ], 'Permanent Account Number - Income Tax Department - Govt. of India'));
  add('passport.pdf', 'Passport (identity + address)', 'VERIFIED', (f) => pdf(f, 'Republic of India - Passport', [
    'Ministry of External Affairs',
    'Type: P    Country Code: IND',
    '',
    'Passport No: N4826153',
    `Surname: ${SURNAME.toUpperCase()}`,
    `Given Name: ${NAME.split(' ').slice(0, -1).join(' ').toUpperCase() || FIRST.toUpperCase()}`,
    `Name: ${NAME}`,
    `Date of Birth: ${DOB}`,
    `Sex: ${SEX}    Nationality: Indian`,
    'Place of Birth: Mysuru, Karnataka',
    'Place of Issue: Bengaluru',
    `Date of Issue: ${day(-800)}    Date of Expiry: ${day(-800 + 3652)}`,
    `Address: ${URBAN_ADDRESS}`,
  ], 'Republic of India - Ministry of External Affairs'));
  add('voter-id.pdf', 'Voter ID / EPIC (identity + address)', 'VERIFIED', (f) => pdf(f, 'Election Commission of India', [
    'Elector Photo Identity Card (EPIC)',
    '',
    'EPIC No: ABC1234567',
    `Name: ${NAME}`,
    `Father's Name: Suresh ${SURNAME}`,
    `Sex: ${GENDER}`,
    `Date of Birth: ${DOB}`,
    `Address: ${URBAN_ADDRESS}`,
    'Assembly Constituency: 160 - Sarvagnanagar',
  ], 'Elector Photo Identity Card'));
  add('driving-licence.pdf', 'Driving licence (identity + address)', 'VERIFIED', (f) => pdf(f, 'Driving Licence', [
    'Government of Karnataka',
    'Transport Department',
    '',
    'DL No: KA01 20110012345',
    `Name: ${NAME}`,
    `Son/Daughter/Wife of: Suresh ${SURNAME}`,
    `Date of Birth: ${DOB}`,
    'Blood Group: B+',
    `Date of Issue: ${day(-2000)}    Valid Till: ${day(-2000 + 7300)}`,
    'Class of Vehicle: LMV, MCWG',
    `Address: ${URBAN_ADDRESS}`,
    'Licensing Authority: RTO Bengaluru (Central)',
  ], 'Union of India - Driving Licence - Government of Karnataka - Transport Department'));
  add('address-proof-urban-electricity-bill.pdf', 'Address proof (utility bill, urban)', 'VERIFIED (address)', (f) => pdf(f, 'Bangalore Electricity Supply Company Limited', [
    'Electricity Bill',
    'Whitefield Sub-Division, Bengaluru',
    '',
    `Bill Date: ${TODAY}`,
    'Consumer No: 7704 5521 09',
    'Account ID: 9912 3345 66',
    `Name: ${NAME}`,
    `Address: ${BILL_ADDRESS}`,
    'Tariff: LT-2(a) Domestic',
    `Billing Period: ${day(-30)} to ${TODAY}`,
    'Units Consumed: 214 kWh',
    'Amount Due (Rs): 1,846',
    `Due Date: ${day(15)}`,
  ], 'BESCOM - Electricity Bill'));
  add('address-proof-rural-ration-card.pdf', 'Address proof (ration card, rural)', 'VERIFIED (address)', (f) => pdf(f, 'Ration Card', [
    'Food and Civil Supplies Department',
    'Government of Karnataka',
    '',
    'Ration Card No: KA-RMN-0045-778812',
    'Card Type: Priority Household (PHH)',
    `Issue Date: ${day(-1200)}`,
    `Name: ${NAME}`,
    'Relation: Head of Family',
    'Family Members: 4',
    `Address: ${RURAL_ADDRESS}`,
    'Fair Price Shop: FPS No 112, Kodihalli',
  ], 'Food and Civil Supplies Department - Government of Karnataka'));

  // ---- must FAIL
  add('invalid/aadhaar-bad-checksum.pdf', 'Aadhaar', 'REJECTED - Aadhaar number fails the Verhoeff checksum', (f) => aadhaar(f, { number: AADHAAR_BAD }));
  add('invalid/pan-wrong-format.pdf', 'PAN card', 'REJECTED - PAN is not in AAAPA9999A format', (f) => pdf(f, 'Income Tax Department', [
    'Govt. of India',
    'Permanent Account Number Card',
    '',
    `Name: ${NAME.toUpperCase()}`,
    `Father's Name: SURESH ${SURNAME.toUpperCase()}`,
    `Date of Birth: ${DOB}`,
    'PAN: ABC1234567',
  ], 'Permanent Account Number - Income Tax Department - Govt. of India'));
  add('invalid/aadhaar-name-mismatch.pdf', 'Aadhaar', 'REJECTED - name on the document does not match the account', (f) => aadhaar(f, { name: 'Someone Else' }));
  add('invalid/random-letter.pdf', 'Any KYC type', 'REJECTED - not an identity document', (f) => pdf(f, 'Letter', [
    `Date: ${TODAY}`,
    '',
    'To,',
    'The Secretary,',
    'Green Meadows Residents Welfare Association,',
    'Bengaluru',
    '',
    'Subject: Request to repair the street light near Block C',
    '',
    'Dear Sir / Madam,',
    'The street light near the Block C gate has not been working for two weeks. Kindly arrange for it to be repaired at the earliest.',
    '',
    'Thanking you,',
    'Yours sincerely,',
    NAME,
  ]));
  void inv;
  return files;
}

// ---------------------------------------------------------------- claim scenarios
// Each scenario writes its files and returns the README row.
// file entries: [fileName, slot label, required?]
const ID = '1-photo-id-proof.pdf';
const SLOT = {
  'photo-id-proof': 'Photo ID proof', 'discharge-summary': 'Discharge summary', 'final-hospital-bill': 'Final hospital bill',
  'diagnostic-report': 'Diagnosis / investigation reports', 'doctor-certificate': "Specialist doctor's certificate",
  'cancelled-cheque': 'Cancelled cheque', prescription: 'Doctor prescription', 'pharmacy-bill': 'Pharmacy bills',
  'ambulance-bill': 'Ambulance bill', 'payment-receipt': 'Payment receipts',
};
const tierOf = (amt) => (amt > 500000 ? 3 : amt > 100000 ? 2 : 1);

const ortho = 'Dr. Meera Iyer (Orthopaedics)';
const physician = 'Dr. Arvind Rao (General Medicine)';

const scenarios = [
  {
    folder: 'accident-hospitalisation', type: 'HOSPITALIZATION',
    outcome: 'ELIGIBLE - accidental injury is covered from day 1; bill total matches the claim.',
    build(dir) {
      aadhaar(path.join(dir, ID));
      dischargeSummary(path.join(dir, '2-discharge-summary.pdf'), {
        hospital: 'sunrise', doctor: ortho,
        history: 'Road traffic accident - two-wheeler skid. Brought to emergency with pain and swelling of the right wrist.',
        investigations: 'X-ray right wrist: displaced fracture of the distal radius.',
        diagnosis: 'Fracture of distal radius (right wrist) due to road traffic accident',
        procedure: 'Open reduction and internal fixation (ORIF) with plate under regional anaesthesia',
        course: 'Uneventful post-operative recovery. Wound healthy. Patient stable and ambulatory at discharge.',
        advice: 'Arm sling for 3 weeks. Tab. Paracetamol 650 mg twice daily for 5 days.',
        followUp: 'Review after 2 weeks for suture removal.',
      });
      return hospitalBill(path.join(dir, '3-final-hospital-bill.pdf'), {
        hospital: 'sunrise', doctor: ortho,
        items: [['Room charges (3 days)', 9000], ['Surgeon and anaesthetist fees', 18000], ['Operation theatre charges', 8500], ['Implant (plate and screws)', 9000], ['Medicines and consumables', 3000], ['X-ray and lab tests', 1000]],
      });
    },
    files: [[ID, 'photo-id-proof'], ['2-discharge-summary.pdf', 'discharge-summary'], ['3-final-hospital-bill.pdf', 'final-hospital-bill']],
  },
  {
    folder: 'dengue-hospitalisation', type: 'HOSPITALIZATION', illness: true,
    outcome: 'ELIGIBLE once the policy is older than 30 days (illness). On a policy younger than 30 days: NOT ELIGIBLE (initial waiting period).',
    build(dir) {
      aadhaar(path.join(dir, ID));
      dischargeSummary(path.join(dir, '2-discharge-summary.pdf'), {
        hospital: 'lakeview', doctor: physician,
        history: 'High grade fever with chills, body ache and headache for 4 days. Petechial rash on both forearms.',
        investigations: 'NS1 antigen positive. Platelet count 38,000 /cumm on admission.',
        diagnosis: 'Dengue fever with thrombocytopenia',
        procedure: 'Conservative management - IV fluids, platelet monitoring, antipyretics',
        course: 'Fever settled on day 3. Platelet count rose to 1,10,000 /cumm. Patient afebrile and tolerating oral diet.',
        advice: 'Oral fluids 3 litres a day. Tab. Paracetamol 650 mg twice daily if fever. Repeat CBC after 3 days.',
      });
      const t = hospitalBill(path.join(dir, '3-final-hospital-bill.pdf'), {
        hospital: 'lakeview', doctor: physician,
        items: [['Room charges (semi-private)', 18000], ['Nursing charges', 6000], ['Doctor visit fees', 9000], ['Lab tests (CBC, NS1, LFT)', 11500], ['IV fluids and medicines', 14500], ['Platelet monitoring kits and consumables', 3000]],
      });
      diagnosticReport(path.join(dir, '4-diagnostic-report-optional.pdf'), {
        hospital: 'lakeview', dept: 'Laboratory Medicine', title: 'Lab Report - Complete Blood Count and Dengue Serology',
        referredBy: physician, reportedBy: 'Dr. Kavitha Shenoy (Pathologist)',
        lines: [
          'Haemoglobin: 13.8 g/dL (Reference range: 13.0 - 17.0)',
          'WBC count: 3,200 /cumm (Reference range: 4,000 - 11,000)',
          'Platelet count: 38,000 /cumm (Reference range: 1,50,000 - 4,50,000)',
          'Haematocrit: 46 % (Reference range: 40 - 50)',
          'Dengue NS1 antigen: POSITIVE',
          'Dengue IgM antibody: Negative',
        ],
        impression: 'Thrombocytopenia with leucopenia; NS1 positive - consistent with dengue fever.',
      });
      return t;
    },
    files: [[ID, 'photo-id-proof'], ['2-discharge-summary.pdf', 'discharge-summary'], ['3-final-hospital-bill.pdf', 'final-hospital-bill'], ['4-diagnostic-report-optional.pdf', 'diagnostic-report', false]],
  },
  {
    folder: 'appendicitis-surgery', type: 'HOSPITALIZATION', illness: true,
    outcome: 'ELIGIBLE once the policy is older than 30 days (illness).',
    build(dir) {
      const doc = 'Dr. Sandeep Hegde (General Surgery)';
      aadhaar(path.join(dir, ID));
      dischargeSummary(path.join(dir, '2-discharge-summary.pdf'), {
        hospital: 'greenfield', doctor: doc,
        history: 'Pain in the right lower abdomen for 1 day with nausea and low grade fever.',
        findings: 'Tenderness at McBurney point, rebound tenderness positive.',
        investigations: 'USG abdomen: inflamed, non-compressible appendix 9 mm. TLC 14,200 /cumm.',
        diagnosis: 'Acute appendicitis',
        procedure: 'Laparoscopic appendectomy under general anaesthesia',
        course: 'Surgery uneventful. Oral diet started on day 1. Port sites healthy.',
        advice: 'Soft diet for 1 week. Cap. Amoxicillin-Clavulanate 625 mg twice daily for 5 days.',
      });
      return hospitalBill(path.join(dir, '3-final-hospital-bill.pdf'), {
        hospital: 'greenfield', doctor: doc,
        items: [['Room charges (2 days)', 12000], ['Surgeon fees', 30000], ['Anaesthesia fees', 10000], ['Operation theatre and laparoscopy set', 22000], ['Medicines and consumables', 13000], ['Lab tests and ultrasound', 8000]],
      });
    },
    files: [[ID, 'photo-id-proof'], ['2-discharge-summary.pdf', 'discharge-summary'], ['3-final-hospital-bill.pdf', 'final-hospital-bill']],
  },
  {
    folder: 'pneumonia-hospitalisation', type: 'HOSPITALIZATION', illness: true,
    outcome: 'ELIGIBLE once the policy is older than 30 days (illness).',
    build(dir) {
      const doc = 'Dr. Farah Siddiqui (Pulmonology)';
      aadhaar(path.join(dir, ID));
      dischargeSummary(path.join(dir, '2-discharge-summary.pdf'), {
        hospital: 'lakeview', doctor: doc,
        history: 'Cough with yellow sputum, fever and breathlessness for 5 days.',
        findings: 'SpO2 91 % on room air. Crepitations over the right lower zone.',
        investigations: 'Chest X-ray: right lower lobe consolidation.',
        diagnosis: 'Community acquired pneumonia (right lower lobe)',
        procedure: 'IV antibiotics, oxygen therapy and nebulisation',
        course: 'Oxygen weaned off on day 3. Fever subsided. SpO2 97 % on room air at discharge.',
        advice: 'Tab. Azithromycin 500 mg once daily for 3 days. Breathing exercises.',
      });
      diagnosticReport(path.join(dir, '4-diagnostic-report.pdf'), {
        hospital: 'lakeview', dept: 'Department of Radiology', title: 'Radiology Report - Chest X-ray (PA view)',
        referredBy: doc, reportedBy: 'Dr. Nikhil Bhat (Radiologist)',
        lines: [
          'Study: X-ray chest PA view',
          'Findings: Homogeneous opacity in the right lower zone with air bronchogram.',
          'Costophrenic angles are clear. Cardiac silhouette is normal.',
        ],
        impression: 'Right lower lobe consolidation - suggestive of pneumonia.',
      });
      return hospitalBill(path.join(dir, '3-final-hospital-bill.pdf'), {
        hospital: 'lakeview', doctor: doc,
        items: [['Room charges (4 days)', 16000], ['Oxygen and nebulisation', 6000], ['Doctor visit fees', 8000], ['IV antibiotics and medicines', 15500], ['Chest X-ray and lab tests', 5500], ['Nursing and consumables', 3000]],
      });
    },
    files: [[ID, 'photo-id-proof'], ['2-discharge-summary.pdf', 'discharge-summary'], ['3-final-hospital-bill.pdf', 'final-hospital-bill'], ['4-diagnostic-report.pdf', 'diagnostic-report', false]],
  },
  {
    folder: 'day-care-cataract', type: 'DAY_CARE', illness: true,
    outcome: 'Amount LIMITED to Rs 50,000 (cataract cap per eye). Cataract has a 2-year waiting period on Individual / Family Floater plans -> NOT ELIGIBLE on a policy younger than 730 days; on Senior Citizen Care it is eligible (20% co-pay -> Rs 40,000 unless the co-pay waiver add-on).',
    build(dir) {
      const doc = 'Dr. Lalitha Menon (Ophthalmology)';
      aadhaar(path.join(dir, ID));
      dischargeSummary(path.join(dir, '2-discharge-summary.pdf'), {
        hospital: 'nethra', doctor: doc, admit: ADMIT, discharge: ADMIT,
        history: 'Gradual painless diminution of vision in the right eye for 8 months. Day care admission.',
        findings: 'Right eye visual acuity 6/36. Dense lens opacity (nucleosclerosis grade III).',
        diagnosis: 'Senile cataract, right eye',
        procedure: 'Phacoemulsification with foldable intraocular lens (IOL) implantation, right eye',
        course: 'Day care procedure under topical anaesthesia. Uneventful. Discharged the same day.',
        advice: 'Moxifloxacin eye drops 4 times a day for 2 weeks. Protective eye shield at night.',
        followUp: 'Review on day 1, day 7 and day 30.',
      });
      return hospitalBill(path.join(dir, '3-final-hospital-bill.pdf'), {
        hospital: 'nethra', doctor: doc, admit: ADMIT, discharge: ADMIT, billDate: ADMIT, title: 'Final Bill (Day Care)',
        items: [['Day care room charges', 5000], ['Surgeon fees', 20000], ['Operation theatre charges', 12000], ['Foldable IOL (lens)', 22000], ['Medicines and consumables', 4000], ['Pre-operative tests (biometry)', 2000]],
      });
    },
    files: [[ID, 'photo-id-proof'], ['2-discharge-summary.pdf', 'discharge-summary'], ['3-final-hospital-bill.pdf', 'final-hospital-bill']],
  },
  {
    folder: 'pre-post-hospitalisation', type: 'PRE_POST_HOSPITALIZATION', illness: true,
    outcome: 'ELIGIBLE once the policy is older than 30 days; hospital bill Rs 7,900 + pharmacy bill Rs 4,500 = Rs 12,400 claimed.',
    build(dir) {
      aadhaar(path.join(dir, ID));
      prescription(path.join(dir, '2-prescription.pdf'), {
        hospital: 'lakeview', doctor: 'Dr. Arvind Rao', qualification: 'MBBS, MD (General Medicine)',
        complaints: 'Post-discharge review after dengue fever. Weakness, mild joint pain.',
        diagnosis: 'Recovering dengue fever - post-hospitalisation follow-up',
        meds: ['Tab. Paracetamol 650 mg - twice daily after food for 5 days', 'Cap. Vitamin B-complex - once daily for 30 days', 'Tab. Pantoprazole 40 mg - once daily before breakfast for 10 days', 'ORS sachets - 2 a day'],
        advice: 'Repeat CBC and platelet count. Review after 1 week.',
      });
      const a = hospitalBill(path.join(dir, '3-final-hospital-bill.pdf'), {
        hospital: 'lakeview', doctor: physician, title: 'Hospital Bill (Pre and Post-hospitalisation)', billPrefix: 'OP',
        subtitle: 'Hospital Bill / Invoice - out-patient expenses linked to the hospitalisation',
        diagnosis: 'Dengue fever with thrombocytopenia - pre and post-hospitalisation care',
        items: [['Pre-admission consultation', 1200], ['Pre-admission lab tests (CBC, NS1)', 2400], ['Post-discharge review consultation', 1200], ['Repeat CBC and platelet count (x2)', 1600], ['Liver function test', 1500]],
      });
      const b = pharmacyBill(path.join(dir, '4-pharmacy-bill.pdf'), {
        doctor: 'Dr. Arvind Rao (General Medicine)',
        items: [['Paracetamol 650 mg tablets (strip of 15)', 2, 120], ['Vitamin B-complex capsules (strip of 10)', 3, 330], ['Pantoprazole 40 mg tablets (strip of 10)', 1, 150], ['ORS sachets', 20, 400], ['Papaya leaf extract tablets', 2, 900], ['Platelet support syrup 200 ml', 2, 600], ['Multivitamin and zinc tablets', 4, 2000]],
      });
      return a + b;
    },
    files: [[ID, 'photo-id-proof'], ['2-prescription.pdf', 'prescription'], ['3-final-hospital-bill.pdf', 'final-hospital-bill'], ['4-pharmacy-bill.pdf', 'pharmacy-bill', false]],
  },
  {
    folder: 'maternity-delivery', type: 'MATERNITY', illness: true, sex: 'F',
    outcome: 'ELIGIBLE only on Family Health Floater with the Maternity add-on and a policy older than 270 days (cap Rs 75,000). Any other plan: NOT ELIGIBLE.',
    build(dir) {
      const doc = 'Dr. Shobha Kulkarni (Obstetrics and Gynaecology)';
      aadhaar(path.join(dir, ID), { gender: 'Female' });
      dischargeSummary(path.join(dir, '2-discharge-summary.pdf'), {
        hospital: 'cauvery', doctor: doc, sex: 'F',
        history: 'G2P1L1 at 39 weeks of gestation admitted in active labour. Antenatal period uneventful.',
        diagnosis: 'Term pregnancy - normal vaginal delivery of a live female baby, 3.1 kg',
        procedure: 'Normal vaginal delivery with episiotomy',
        course: 'Mother and baby stable. Breast feeding established. Episiotomy wound healthy.',
        advice: 'Tab. Iron and folic acid once daily for 3 months. Tab. Calcium twice daily.',
        followUp: 'Postnatal review after 6 weeks. Baby vaccination as per schedule.',
      });
      return hospitalBill(path.join(dir, '3-final-hospital-bill.pdf'), {
        hospital: 'cauvery', doctor: doc,
        items: [['Room charges (2 days)', 14000], ['Delivery charges (labour room)', 18000], ['Obstetrician fees', 20000], ['Paediatrician fees (newborn care)', 6000], ['Medicines and consumables', 8000], ['Lab tests', 4000]],
      });
    },
    files: [[ID, 'photo-id-proof'], ['2-discharge-summary.pdf', 'discharge-summary'], ['3-final-hospital-bill.pdf', 'final-hospital-bill']],
  },
  {
    folder: 'critical-illness-heart-attack', type: 'CRITICAL_ILLNESS', illness: true, ci: true, amount: 450000,
    outcome: 'ELIGIBLE (lump sum, capped at the sum insured) on the Critical Illness plan, if the policy was older than 90 days at diagnosis AND 30+ days have passed since diagnosis (generate with --days-ago 30 or more; otherwise NEEDS_MORE_INFO - survival period). Any other plan: NOT ELIGIBLE.',
    build(dir) {
      const doc = 'Dr. Prakash Nair (Cardiology)';
      aadhaar(path.join(dir, ID));
      diagnosticReport(path.join(dir, '2-diagnostic-report.pdf'), {
        hospital: 'hridaya', dept: 'Cardiac Laboratory and Cath Lab', title: 'Cardiac Investigation Report - ECG, Troponin I and Coronary Angiography',
        referredBy: doc, reportedBy: 'Dr. Prakash Nair (Interventional Cardiologist)',
        lines: [
          'ECG: ST elevation in leads V1 - V4 with reciprocal ST depression in II, III, aVF.',
          'Troponin I (high sensitivity): 18.6 ng/mL (Reference range: below 0.04)',
          'CK-MB: 96 U/L (Reference range: below 25)',
          'Coronary angiography: 95 % thrombotic occlusion of the proximal left anterior descending artery.',
          '2D Echo: regional wall motion abnormality of the anterior wall, LVEF 40 %.',
        ],
        impression: 'Acute anterior wall ST elevation myocardial infarction (STEMI) with single vessel coronary artery disease.',
      });
      doctorCertificate(path.join(dir, '3-doctor-certificate.pdf'), {
        hospital: 'hridaya', doctor: 'Dr. Prakash Nair', qualification: 'MD, DM (Cardiology)',
        diagnosis: 'Acute myocardial infarction (anterior wall STEMI)',
        body: [
          `The patient was first diagnosed on ${ADMIT} with acute myocardial infarction, confirmed by ECG, raised Troponin I and coronary angiography.`,
          'Primary angioplasty with a drug eluting stent to the left anterior descending artery was performed.',
          'There was no known heart disease before this event.',
        ],
      });
      dischargeSummary(path.join(dir, '4-discharge-summary-optional.pdf'), {
        hospital: 'hridaya', doctor: doc,
        history: 'Sudden severe central chest pain radiating to the left arm with sweating for 1 hour.',
        diagnosis: 'Acute anterior wall myocardial infarction',
        procedure: 'Primary PTCA with drug eluting stent to proximal LAD',
        course: 'Pain relieved after angioplasty. Observed in CCU for 48 hours. Haemodynamically stable.',
        advice: 'Tab. Aspirin 75 mg once daily, Tab. Ticagrelor 90 mg twice daily, Tab. Atorvastatin 80 mg once daily.',
        followUp: 'Cardiology review after 1 week. Cardiac rehabilitation.',
      });
      return 450000;
    },
    files: [[ID, 'photo-id-proof'], ['2-diagnostic-report.pdf', 'diagnostic-report'], ['3-doctor-certificate.pdf', 'doctor-certificate'], ['4-discharge-summary-optional.pdf', 'discharge-summary', false]],
  },
  {
    folder: 'critical-illness-cancer', type: 'CRITICAL_ILLNESS', illness: true, ci: true, amount: 800000,
    outcome: 'Tier 3: ELIGIBLE on the Critical Illness plan (sum insured at least Rs 8,00,000), policy older than 90 days at diagnosis and 30+ days since diagnosis (use --days-ago 30+). Cancelled cheque included for the Tier 3 requirement.',
    build(dir) {
      const doc = 'Dr. Revathi Subramanian (Medical Oncology)';
      aadhaar(path.join(dir, ID));
      diagnosticReport(path.join(dir, '2-diagnostic-report.pdf'), {
        hospital: 'amrita', dept: 'Department of Histopathology', title: 'Histopathology Report - Core Needle Biopsy, Left Breast Lump',
        referredBy: doc, reportedBy: 'Dr. Ganesh Murthy (Consultant Pathologist)',
        lines: [
          'Specimen: Ultrasound-guided core needle biopsy, left breast lump (3 cores).',
          'Gross: Three grey-white linear cores, 1.2 - 1.6 cm each.',
          'Microscopy: Infiltrating nests and cords of malignant ductal epithelial cells with marked atypia; mitoses 14/10 HPF.',
          'Immunohistochemistry: ER positive (80 %), PR positive (60 %), HER2/neu negative (1+), Ki-67 30 %.',
          'Grade: Modified Bloom-Richardson grade II.',
        ],
        impression: 'Invasive ductal carcinoma, left breast (NST), grade II.',
      });
      doctorCertificate(path.join(dir, '3-doctor-certificate.pdf'), {
        hospital: 'amrita', doctor: 'Dr. Revathi Subramanian', qualification: 'MD, DM (Medical Oncology)',
        diagnosis: 'Invasive ductal carcinoma of the left breast (cancer of specified severity), stage IIA',
        body: [
          `The patient was first diagnosed on ${ADMIT} with invasive ductal carcinoma of the left breast, confirmed on core needle biopsy.`,
          'Staging work-up shows a 3.2 cm tumour with one ipsilateral axillary node (cT2 N1 M0, stage IIA).',
          'The patient is planned for neoadjuvant chemotherapy followed by modified radical mastectomy.',
        ],
      });
      cancelledCheque(path.join(dir, '4-cancelled-cheque.pdf'));
      return 800000;
    },
    files: [[ID, 'photo-id-proof'], ['2-diagnostic-report.pdf', 'diagnostic-report'], ['3-doctor-certificate.pdf', 'doctor-certificate'], ['4-cancelled-cheque.pdf', 'cancelled-cheque']],
  },
  {
    folder: 'critical-illness-stroke', type: 'CRITICAL_ILLNESS', illness: true, ci: true, amount: 300000,
    outcome: 'Tier 2: ELIGIBLE on the Critical Illness plan if the policy was older than 90 days at diagnosis and 30+ days have passed since diagnosis (use --days-ago 30+).',
    build(dir) {
      const doc = 'Dr. Vinay Gowda (Neurology)';
      aadhaar(path.join(dir, ID));
      diagnosticReport(path.join(dir, '2-diagnostic-report.pdf'), {
        hospital: 'neuro', dept: 'Department of Radiology', title: 'MRI Brain with Diffusion and MR Angiography',
        referredBy: doc, reportedBy: 'Dr. Sneha Pai (Neuroradiologist)',
        lines: [
          'Study: MRI brain (plain) with DWI, ADC and MR angiography of the circle of Willis.',
          'Findings: Acute infarct in the left middle cerebral artery territory involving the left frontoparietal cortex and corona radiata (diffusion restriction with low ADC).',
          'MR angiography: occlusion of the superior division of the left MCA.',
          'No haemorrhagic transformation. Ventricles normal.',
        ],
        impression: 'Acute ischaemic stroke - left MCA territory infarct.',
      });
      doctorCertificate(path.join(dir, '3-doctor-certificate.pdf'), {
        hospital: 'neuro', doctor: 'Dr. Vinay Gowda', qualification: 'MD, DM (Neurology)',
        diagnosis: 'Acute ischaemic stroke (left MCA territory) with right hemiparesis',
        body: [
          `The patient was first diagnosed on ${ADMIT} with an acute ischaemic stroke, confirmed on MRI brain.`,
          'The patient has residual right sided weakness (power 3/5) and expressive aphasia requiring physiotherapy and speech therapy.',
        ],
      });
      return 300000;
    },
    files: [[ID, 'photo-id-proof'], ['2-diagnostic-report.pdf', 'diagnostic-report'], ['3-doctor-certificate.pdf', 'doctor-certificate']],
  },
  {
    folder: 'opd-consultation', type: 'OPD', illness: true,
    outcome: 'ELIGIBLE only with the OPD cover add-on (and a policy older than 30 days). Without the add-on: NOT ELIGIBLE.',
    build(dir) {
      aadhaar(path.join(dir, ID));
      prescription(path.join(dir, '2-prescription.pdf'), {
        hospital: 'clinic', doctor: 'Dr. Neha Joshi', qualification: 'MBBS, MD (Family Medicine)',
        complaints: 'Sore throat, fever 100.8 F and body ache for 2 days.',
        diagnosis: 'Acute pharyngitis',
        meds: ['Tab. Azithromycin 500 mg - once daily for 3 days', 'Tab. Paracetamol 650 mg - twice daily for 3 days', 'Betadine gargle - twice daily'],
        advice: 'Warm saline gargles, plenty of oral fluids. Review if fever persists beyond 3 days.',
      });
      return hospitalBill(path.join(dir, '3-final-hospital-bill.pdf'), {
        hospital: 'clinic', doctor: 'Dr. Neha Joshi (Family Medicine)', diagnosis: 'Acute pharyngitis', noStay: true, billPrefix: 'OPD', title: 'Invoice (Out-patient)',
        subtitle: 'Clinic Invoice / Bill - out-patient consultation',
        items: [['Consultation fee', 800], ['Throat swab test', 600], ['CBC test', 400]],
      });
    },
    files: [[ID, 'photo-id-proof'], ['2-prescription.pdf', 'prescription'], ['3-final-hospital-bill.pdf', 'final-hospital-bill']],
  },
  {
    folder: 'ambulance-accident', type: 'AMBULANCE',
    outcome: 'ELIGIBLE - road ambulance after an accident, Rs 4,500 is within the Rs 5,000 ambulance limit.',
    build(dir) {
      aadhaar(path.join(dir, ID));
      const t = ambulanceBill(path.join(dir, '2-ambulance-bill.pdf'), {
        pickup: 'Accident site, Outer Ring Road near Marathahalli bridge, Bengaluru',
        drop: `${H.trauma.name}, Tumkur Road, Bengaluru`,
        km: 24, reason: 'Road traffic accident - emergency transfer',
        items: [['Base fare (BLS ambulance)', 1500], ['Distance charges (24 km x Rs 75)', 1800], ['Oxygen and first aid', 700], ['Paramedic charges', 500]],
      });
      dischargeSummary(path.join(dir, '3-discharge-summary.pdf'), {
        hospital: 'trauma', doctor: 'Dr. Rohit Saxena (Orthopaedics)',
        history: 'Road traffic accident - car hit from the side. Brought by ambulance with chest pain and difficulty breathing.',
        investigations: 'X-ray chest: undisplaced fractures of the left 5th and 6th ribs. No pneumothorax.',
        diagnosis: 'Undisplaced fracture of left 5th and 6th ribs due to road traffic accident',
        procedure: 'Conservative management - analgesia, chest physiotherapy and incentive spirometry',
        course: 'Pain controlled. Saturation normal on room air. Mobilised on day 2.',
        advice: 'Tab. Aceclofenac 100 mg twice daily for 5 days. Avoid lifting weights for 4 weeks.',
      });
      return t;
    },
    files: [[ID, 'photo-id-proof'], ['2-ambulance-bill.pdf', 'ambulance-bill'], ['3-discharge-summary.pdf', 'discharge-summary']],
  },
  {
    folder: 'tier2-multiple-fractures', type: 'HOSPITALIZATION',
    outcome: 'Tier 2: ELIGIBLE - accident (no waiting period), diagnostic report included as required above Rs 1,00,000.',
    build(dir) {
      const doc = 'Dr. Rohit Saxena (Orthopaedics)';
      aadhaar(path.join(dir, ID));
      dischargeSummary(path.join(dir, '2-discharge-summary.pdf'), {
        hospital: 'trauma', doctor: doc,
        history: 'Road traffic accident - motorcycle collided with a car. Unable to bear weight on the right leg.',
        findings: 'Deformity and swelling of the right thigh and leg. Distal pulses palpable.',
        diagnosis: 'Fracture shaft of right femur and fracture of right tibia due to road traffic accident',
        procedure: 'Closed reduction and internal fixation - interlocking nail right femur and right tibia',
        course: 'Post-operative period uneventful. Mobilised with walker, non weight bearing on the right leg.',
        advice: 'Tab. Aceclofenac 100 mg twice daily for 7 days. Physiotherapy daily.',
        followUp: 'Review after 2 weeks with X-ray.',
      });
      const t = hospitalBill(path.join(dir, '3-final-hospital-bill.pdf'), {
        hospital: 'trauma', doctor: doc,
        items: [['Room charges (7 days)', 42000], ['Surgeon and assistant fees', 65000], ['Anaesthesia fees', 18000], ['Operation theatre charges', 35000], ['Implants (2 interlocking nails and screws)', 72000], ['Medicines and consumables', 25000], ['X-ray and CT scan', 12000], ['Physiotherapy', 6000]],
      });
      diagnosticReport(path.join(dir, '4-diagnostic-report.pdf'), {
        hospital: 'trauma', dept: 'Department of Radiology', title: 'Radiology Report - X-ray and CT Scan, Right Lower Limb',
        referredBy: doc, reportedBy: 'Dr. Anil Kamath (Radiologist)',
        lines: [
          'Study: X-ray right thigh and leg (AP and lateral); CT scan right knee and leg with 3D reconstruction.',
          'Findings: Transverse fracture of the mid-shaft of the right femur with 1 cm overriding.',
          'Oblique fracture of the distal third of the right tibia shaft. No intra-articular extension.',
        ],
        impression: 'Fracture shaft of right femur and fracture distal third of right tibia (post-traumatic).',
      });
      return t;
    },
    files: [[ID, 'photo-id-proof'], ['2-discharge-summary.pdf', 'discharge-summary'], ['3-final-hospital-bill.pdf', 'final-hospital-bill'], ['4-diagnostic-report.pdf', 'diagnostic-report']],
  },
  {
    folder: 'tier3-polytrauma', type: 'HOSPITALIZATION',
    outcome: 'Tier 3: ELIGIBLE - accident (no waiting period), diagnostic report + specialist certificate + cancelled cheque included as required above Rs 5,00,000 (sum insured must be at least Rs 6,50,000).',
    build(dir) {
      const doc = 'Dr. Aditya Bhaskar (Neurosurgery)';
      aadhaar(path.join(dir, ID));
      dischargeSummary(path.join(dir, '2-discharge-summary.pdf'), {
        hospital: 'trauma', doctor: doc,
        history: 'Road traffic accident - pedestrian hit by a speeding car. Brought unconscious, GCS 9/15.',
        findings: 'Scalp laceration, left chest wall tenderness, deformity of the left forearm.',
        diagnosis: 'Polytrauma due to road traffic accident - head injury with left frontal contusion and subdural haematoma, left haemothorax, fracture of left radius and ulna',
        procedure: 'Left frontal craniotomy and evacuation of subdural haematoma; intercostal drain; ORIF left forearm',
        course: 'Managed in ICU for 8 days with ventilator support for 3 days. GCS improved to 15/15. Shifted to ward and mobilised.',
        advice: 'Tab. Levetiracetam 500 mg twice daily. Tab. Paracetamol 650 mg twice daily. Physiotherapy.',
        followUp: 'Neurosurgery and orthopaedics review after 2 weeks with CT scan brain.',
      });
      const t = hospitalBill(path.join(dir, '3-final-hospital-bill.pdf'), {
        hospital: 'trauma', doctor: doc,
        items: [['ICU charges (8 days)', 160000], ['Room charges (6 days)', 36000], ['Ventilator charges (3 days)', 30000], ['Surgeon fees (neurosurgery and orthopaedics)', 140000], ['Anaesthesia fees', 35000], ['Operation theatre charges (2 surgeries)', 70000], ['Implants (plates and screws)', 45000], ['Medicines, blood products and consumables', 84000], ['CT scans, X-rays and lab tests', 38000], ['Physiotherapy', 12000]],
      });
      diagnosticReport(path.join(dir, '4-diagnostic-report.pdf'), {
        hospital: 'trauma', dept: 'Department of Radiology', title: 'Radiology Report - CT Scan Brain, CT Chest and X-ray Left Forearm',
        referredBy: doc, reportedBy: 'Dr. Anil Kamath (Radiologist)',
        lines: [
          'CT scan brain (plain): left frontal contusion with acute subdural haematoma 9 mm thick, midline shift 6 mm.',
          'CT chest: moderate left haemothorax; fractures of left 4th - 7th ribs.',
          'X-ray left forearm: displaced fractures of the shafts of the left radius and ulna.',
        ],
        impression: 'Polytrauma: acute left frontal subdural haematoma with contusion, left haemothorax with rib fractures, fracture both bones left forearm.',
      });
      doctorCertificate(path.join(dir, '5-doctor-certificate.pdf'), {
        hospital: 'trauma', doctor: 'Dr. Aditya Bhaskar', qualification: 'MS, MCh (Neurosurgery)',
        diagnosis: 'Polytrauma with head injury (acute subdural haematoma) due to road traffic accident',
        body: [
          `The patient was admitted on ${ADMIT} after a road traffic accident and diagnosed with a head injury with acute subdural haematoma, left haemothorax and fractures of the left forearm.`,
          'The patient required emergency craniotomy, ICU care with ventilator support, and surgery for the forearm fractures.',
          'The treatment was medically necessary and the patient is fit for discharge with follow-up.',
        ],
      });
      cancelledCheque(path.join(dir, '6-cancelled-cheque.pdf'));
      return t;
    },
    files: [[ID, 'photo-id-proof'], ['2-discharge-summary.pdf', 'discharge-summary'], ['3-final-hospital-bill.pdf', 'final-hospital-bill'], ['4-diagnostic-report.pdf', 'diagnostic-report'], ['5-doctor-certificate.pdf', 'doctor-certificate'], ['6-cancelled-cheque.pdf', 'cancelled-cheque']],
  },
  {
    folder: 'cosmetic-surgery', type: 'HOSPITALIZATION',
    outcome: 'NOT ELIGIBLE - cosmetic surgery is a permanent exclusion.',
    build(dir) {
      const doc = 'Dr. Kiran Desai (Plastic Surgery)';
      aadhaar(path.join(dir, ID));
      dischargeSummary(path.join(dir, '2-discharge-summary.pdf'), {
        hospital: 'sunrise', doctor: doc,
        history: 'Elective admission for nasal reshaping on patient request.',
        diagnosis: 'Dorsal nasal hump - cosmetic concern',
        procedure: 'Cosmetic rhinoplasty',
        course: 'Uneventful. Nasal splint in place.',
        advice: 'Tab. Paracetamol 650 mg twice daily for 3 days. Keep the head elevated.',
      });
      return hospitalBill(path.join(dir, '3-final-hospital-bill.pdf'), {
        hospital: 'sunrise', doctor: doc,
        items: [['Room charges', 4000], ['Surgeon fees', 60000], ['Operation theatre charges', 15000], ['Medicines and consumables', 6000]],
      });
    },
    files: [[ID, 'photo-id-proof'], ['2-discharge-summary.pdf', 'discharge-summary'], ['3-final-hospital-bill.pdf', 'final-hospital-bill']],
  },
  {
    folder: 'incomplete-bill', type: 'HOSPITALIZATION', amount: 60000,
    outcome: 'ELIGIBLE but the estimate is LIMITED to the Rs 20,000 bill total (Rs 60,000 claimed).',
    build(dir) {
      aadhaar(path.join(dir, ID));
      dischargeSummary(path.join(dir, '2-discharge-summary.pdf'), {
        hospital: 'sunrise', doctor: ortho,
        history: 'Fell from stairs at home; pain in the left ankle.',
        diagnosis: 'Fracture of the left ankle (bimalleolar) after a fall',
        procedure: 'Closed reduction and plaster cast',
        course: 'Pain controlled. Cast check X-ray satisfactory.',
        advice: 'Non weight bearing for 6 weeks. Tab. Paracetamol 650 mg twice daily for 5 days.',
      });
      hospitalBill(path.join(dir, '3-final-hospital-bill.pdf'), {
        hospital: 'sunrise', doctor: ortho,
        items: [['Room charges', 6000], ['Doctor fees', 8000], ['Plaster and consumables', 4500], ['X-ray', 1500]],
      });
      return 60000;
    },
    files: [[ID, 'photo-id-proof'], ['2-discharge-summary.pdf', 'discharge-summary'], ['3-final-hospital-bill.pdf', 'final-hospital-bill']],
  },
  {
    folder: 'wrong-document', type: 'HOSPITALIZATION', wrongSlot: { '2-discharge-summary.pdf': 'HOSPITAL_BILL' },
    outcome: 'NEEDS_MORE_INFO - the file uploaded as the discharge summary is actually a hospital bill.',
    build(dir) {
      aadhaar(path.join(dir, ID));
      const opts = {
        hospital: 'greenfield', doctor: ortho, diagnosis: 'Fracture of the right ankle (lateral malleolus) after a fall at home',
        items: [['Room charges (2 days)', 8000], ['Doctor fees', 9000], ['Plaster and consumables', 5000], ['X-ray', 2000], ['Medicines', 3500]],
      };
      hospitalBill(path.join(dir, '2-discharge-summary.pdf'), opts); // deliberately a BILL in the discharge-summary slot
      return hospitalBill(path.join(dir, '3-final-hospital-bill.pdf'), opts);
    },
    files: [[ID, 'photo-id-proof'], ['2-discharge-summary.pdf', 'discharge-summary (deliberately a bill)'], ['3-final-hospital-bill.pdf', 'final-hospital-bill']],
  },
];

// ---------------------------------------------------------------- run
fs.mkdirSync(OUT, { recursive: true });
fs.rmSync(path.join(OUT, 'kyc'), { recursive: true, force: true });
const kycFiles = kyc();
console.log(`+ kyc/ (${kycFiles.length} files)`);

const rows = [];
for (const s of scenarios) {
  const dir = path.join(OUT, s.folder);
  fs.rmSync(dir, { recursive: true, force: true });
  lastDiagnosis = null;
  const billed = s.build(dir);
  const amount = s.amount || billed;
  rows.push({ ...s, amount, tier: tierOf(amount) });
  console.log(`+ ${s.folder.padEnd(32)} ${s.type.padEnd(25)} Rs ${inr(amount).padStart(9)}  tier ${tierOf(amount)}`);
}

// ---------------------------------------------------------------- README
const slotLabel = (slot) => SLOT[slot.replace(/ \(.*\)$/, '')] ? `${SLOT[slot.replace(/ \(.*\)$/, '')]}${slot.includes('(') ? ' *(deliberately a bill)*' : ''}` : slot;
const md = [];
md.push(
  '# Sample claim and KYC documents',
  '',
  `Generated ${new Date().toISOString().slice(0, 10)} for **${NAME}**, date of birth **${DOB}**, admission ${ADMIT} (\`--days-ago ${AGO}\`), discharge ${DISCHARGE}.`,
  '',
  'All names of hospitals, doctors, banks, ID numbers and addresses are **fictitious** test data.',
  '',
  '## Regenerate with your own details',
  '',
  'The name and date of birth must match the **customer account** (profile name and date of birth), otherwise the KYC verification and the claim identity checks will fail.',
  '',
  '```',
  'npm run claims:samples -- --name "Your Full Name" --dob DD/MM/YYYY --gender female --days-ago 0',
  '```',
  '',
  '- `--name` (default `Ravi Kumar`) - patient / holder name on every document. The PAN 5th letter is the first letter of the surname.',
  '- `--dob` (default `15/05/1990`) - date of birth on the KYC documents (DD/MM/YYYY); ages on medical documents are derived from it.',
  '- `--gender` (default `male`) - `male`, `female` or `other`; printed on Aadhaar, passport, voter ID and as Age / Sex on medical documents.',
  '- `--days-ago` (default `0`) - admission / diagnosis date = today minus N days; discharge = today.',
  '',
  '## Policy prerequisites (read before filing)',
  '',
  '- **Accidents are covered from day 1.** Illness scenarios need a policy **older than 30 days** (initial waiting period), otherwise the AI says NOT ELIGIBLE. For testing, use a policy whose start date is more than 30 days before the admission date.',
  '- **Critical illness** claims need the **Critical Illness** plan (any other plan: NOT ELIGIBLE), a policy that was older than **90 days** at diagnosis, and the benefit is paid only after a **30-day survival period** - generate with `--days-ago 30` (or more) to get ELIGIBLE, otherwise the result is NEEDS_MORE_INFO.',
  '- **Maternity** needs the **Family Health Floater** plan with the **Maternity add-on** and a policy older than **270 days** (cap Rs 75,000).',
  '- **OPD** needs the **OPD cover add-on**.',
  '- **Cataract** (and hernia, joint replacement, kidney stones) has a **2-year** waiting period on Individual / Family Floater plans; cataract is capped at Rs 50,000 per eye.',
  '- You can claim **more than once on the same policy**. A second claim within **6 months** of a previous one is still assessed normally; it only shows a **warning** for the claims team to check the same treatment is not claimed twice (within 10 months: a routine look at the history). It never makes the claim NOT ELIGIBLE on its own.',
  '- The claim amount must fit within the **remaining sum insured**.',
  '- Larger claims need extra documents: **Tier 1** (up to Rs 1,00,000) standard documents; **Tier 2** (Rs 1,00,001 - Rs 5,00,000) also a diagnosis / investigation report; **Tier 3** (above Rs 5,00,000) also a diagnosis report, a specialist doctor\'s certificate and a cancelled cheque.',
  '',
  '## KYC documents (`kyc/`)',
  '',
  'Upload these in the KYC section of the customer profile. Every identity document carries `Name:` and `Date of Birth:` lines; address-proof bills carry `Name:` and `Address:` only.',
  '',
  '| File | Upload as | Key details | Expected result |',
  '|---|---|---|---|',
);
const kycDetail = {
  'aadhaar-card.pdf': `Aadhaar No ${groupAadhaar(AADHAAR_URBAN)} (valid Verhoeff), urban address 560038`,
  'aadhaar-card-rural.pdf': `Aadhaar No ${groupAadhaar(AADHAAR_RURAL)} (valid Verhoeff), village address 562117`,
  'pan-card.pdf': `PAN ${PAN} (4th letter P = individual, 5th letter = surname initial)`,
  'passport.pdf': 'Passport No letter + 7 digits, place of issue Bengaluru, address 560038',
  'voter-id.pdf': 'EPIC No ABC1234567, address 560038',
  'driving-licence.pdf': 'DL No KA01 20110012345, address 560038',
  'address-proof-urban-electricity-bill.pdf': `BESCOM bill dated today, Whitefield address 560066`,
  'address-proof-rural-ration-card.pdf': 'Ration card, Kodihalli village address 562117',
  'invalid/aadhaar-bad-checksum.pdf': `Aadhaar No ${groupAadhaar(AADHAAR_BAD)} fails Verhoeff`,
  'invalid/pan-wrong-format.pdf': 'PAN ABC1234567',
  'invalid/aadhaar-name-mismatch.pdf': 'Valid number, Name: Someone Else',
  'invalid/random-letter.pdf': 'Plain letter, no ID keywords',
};
for (const f of kycFiles) md.push(`| \`${f.rel}\` | ${f.docType} | ${kycDetail[f.rel]} | ${f.expected} |`);

md.push(
  '',
  '## Claim scenarios',
  '',
  `Incident date to enter = admission date **${ADMIT}** for every scenario (for critical illness this is the date of diagnosis). The photo ID in every folder is an Aadhaar with a valid number for ${NAME}. Files marked *optional* can be left out.`,
  '',
  '| Folder | Claim type | Amount to enter | Incident date | Tier | Files -> upload slot | Expected AI outcome |',
  '|---|---|---|---|---|---|---|',
);
for (const r of rows) {
  const files = r.files.map(([f, slot, req]) => `\`${f}\` -> ${slotLabel(slot)}${req === false ? ' *(optional)*' : ''}`).join('<br>');
  md.push(`| \`${r.folder}\` | ${r.type} | Rs ${inr(r.amount)} | ${ADMIT} | ${r.tier} | ${files} | ${r.outcome} |`);
}
md.push(
  '',
  '## Notes',
  '',
  '- Documents use one `Label: value` per line so the rule-based extractor (used when no language model is configured) reads the patient name, dates, hospital, doctor, diagnosis and bill totals (`Grand Total (Rs)` / `Net Payable (Rs)`).',
  '- `pre-post-hospitalisation`: the claim amount is the hospital bill plus the pharmacy bill.',
  '- `critical-illness-*`: the amount is a lump sum, so no hospital bill is needed.',
  '- `wrong-document`: re-upload `3-final-hospital-bill.pdf` with a real discharge summary (e.g. from `accident-hospitalisation`) to see the claim move on.',
  '',
);
fs.writeFileSync(path.join(OUT, 'README.md'), md.join('\n'));
console.log(`\nWrote ${path.relative(ROOT, OUT)}/README.md`);
