#!/usr/bin/env node
// Generates the 8 sample knowledge-base PDFs in docs/knowledge-base/ (content matches the seeded plan catalog).
//   npm run knowledge:generate
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'knowledge-base');

const COMMON_CASHLESS = 'Cashless treatment is available at more than 10,000 network hospitals. Show your e-card at the hospital insurance desk; the hospital sends a pre-authorisation request and we respond within 1 hour for planned admissions and 30 minutes for emergencies.';

export const DOCUMENTS = [
  {
    file: 'HealthSecureIndividual.pdf', category: 'PLAN_DOCUMENT', planType: 'INDIVIDUAL',
    title: 'Health Secure Individual - Policy Wording',
    sections: [
      ['1. Plan Overview', [
        'Health Secure Individual is a comprehensive health insurance plan for one adult aged 18 to 65 years at entry. Sum insured options range from Rs 3 lakh to Rs 1 crore. The policy term can be 1, 2 or 3 years, with a 5% discount for 2 years and 10% for 3 years.',
        'Lifelong renewability is guaranteed. Premium depends on age, sum insured, tobacco use and pre-existing diseases.',
      ]],
      ['2. What Is Covered', [
        'In-patient hospitalisation: room rent, ICU charges, doctor fees, surgery, medicines and diagnostics when hospitalised for at least 24 hours.',
        'Pre-hospitalisation expenses for 60 days and post-hospitalisation expenses for 180 days.',
        'Day-care procedures such as cataract surgery, dialysis and chemotherapy that need less than 24 hours of hospitalisation are covered.',
        'Cancer treatment including chemotherapy, radiotherapy and surgery is covered up to the sum insured after the initial 30-day waiting period.',
        'Road ambulance charges up to Rs 5,000 per hospitalisation. A free annual health check-up is provided from the second policy year.',
        'No-claim bonus: the sum insured increases by 25% for every claim-free year, up to 100%.',
      ]],
      ['3. Waiting Periods', [
        'Initial waiting period: 30 days from the policy start date for any illness. Accidental injuries are covered from day 1 with no waiting period.',
        'Pre-existing diseases (PED) such as diabetes, hypertension and thyroid disorders are covered after 2 years of continuous coverage.',
        'Specific illnesses such as cataract, hernia, joint replacement and kidney stones have a 2-year waiting period.',
        'Maternity is not covered under Health Secure Individual. Customers who need maternity cover should choose the Family Health Floater with the Maternity add-on.',
      ]],
      ['4. Optional Add-ons', [
        'Room rent waiver (8% extra premium): removes the room rent limit so any room category can be chosen.',
        'OPD cover (10% extra premium): covers doctor consultations, diagnostic tests and pharmacy bills without hospitalisation, up to Rs 25,000 a year.',
        'Sum insured restore (6% extra premium): restores 100% of the sum insured once a year if it is exhausted by claims.',
      ]],
      ['5. Exclusions', [
        'Cosmetic or plastic surgery unless needed after an accident, self-inflicted injuries, treatment for alcohol or drug abuse, experimental treatments, and expenses outside India are not covered.',
        'Room rent is limited to 1% of the sum insured per day unless the Room rent waiver add-on is chosen.',
      ]],
      ['6. Claims', [COMMON_CASHLESS, 'For reimbursement claims, submit documents within 30 days of discharge. See the Claims Guide for the full process.']],
    ],
  },
  {
    file: 'FamilyHealthFloater.pdf', category: 'PLAN_DOCUMENT', planType: 'FAMILY_FLOATER',
    title: 'Family Health Floater - Policy Wording',
    sections: [
      ['1. Plan Overview', [
        'Family Health Floater covers up to 6 family members - self, spouse, dependent children and parents - under one shared sum insured. The eldest member must be 18 to 65 years old at entry. Sum insured options range from Rs 5 lakh to Rs 2 crore.',
        'Premium is based on the age of the eldest member. Each additional member adds 45% to the base premium. Policy terms are 1, 2 or 3 years.',
      ]],
      ['2. What Is Covered', [
        'In-patient hospitalisation for any covered family member, including room rent, ICU, surgery, medicines and diagnostics.',
        'Pre-hospitalisation (60 days) and post-hospitalisation (180 days) expenses, and day-care procedures.',
        'New-born baby cover from day 1 for babies born during the policy period, when the Maternity add-on is active.',
        'Cancer treatment, including chemotherapy and radiotherapy, is covered for every insured member up to the shared sum insured.',
        'No-claim bonus of 25% per claim-free year, up to 100% of the sum insured.',
      ]],
      ['3. Maternity Add-on', [
        'Maternity cover is available as an add-on for 15% extra premium. It covers normal and caesarean delivery expenses up to Rs 75,000 per delivery, including pre-natal and post-natal care up to 30 days.',
        'Maternity has a waiting period of 9 months from the date the add-on starts. A maximum of 2 deliveries are covered during the lifetime of the policy.',
        'Infertility treatment and surrogacy are not covered.',
      ]],
      ['4. Waiting Periods', [
        'Initial waiting period: 30 days for illnesses. Accidents are covered from day 1 with no waiting period.',
        'Pre-existing diseases of any member are covered after 3 years of continuous coverage.',
        'Specific illnesses (cataract, hernia, joint replacement) have a 2-year waiting period.',
      ]],
      ['5. Other Add-ons and Exclusions', [
        'OPD cover for the family (10% extra) and Sum insured restore (6% extra) are available.',
        'Exclusions: cosmetic surgery, infertility treatment, self-inflicted injuries, and treatment outside India.',
      ]],
    ],
  },
  {
    file: 'SeniorCitizenCare.pdf', category: 'PLAN_DOCUMENT', planType: 'SENIOR_CITIZEN',
    title: 'Senior Citizen Care - Policy Wording',
    sections: [
      ['1. Plan Overview', [
        'Senior Citizen Care is designed for people aged 60 to 80 years at entry. Sum insured options range from Rs 3 lakh to Rs 25 lakh, for a policy term of 1 or 2 years. No pre-policy medical tests are required for sum insured up to Rs 10 lakh.',
      ]],
      ['2. What Is Covered', [
        'In-patient hospitalisation, ICU, pre-hospitalisation (30 days) and post-hospitalisation (60 days) expenses.',
        'Domiciliary treatment: treatment taken at home for more than 3 days when the patient cannot be moved to hospital, on a doctor\'s advice.',
        'Day-care procedures and an annual health check-up are included.',
        'Cancer treatment is covered up to the sum insured, subject to the co-payment.',
      ]],
      ['3. Co-payment', [
        'Every claim under Senior Citizen Care carries a 20% co-payment: the insured person pays 20% of each admissible claim amount and SecureLife pays 80%.',
        'The Co-payment waiver add-on (18% extra premium) removes the 20% co-payment so that SecureLife pays 100% of admissible claims.',
      ]],
      ['4. Waiting Periods', [
        'Initial waiting period: 30 days for illnesses. Accidents are covered from day 1.',
        'Pre-existing diseases such as diabetes, high blood pressure and heart conditions are covered after only 1 year of continuous coverage - the shortest PED waiting period of all SecureLife plans.',
      ]],
      ['5. Home Care Add-on and Exclusions', [
        'The Home care treatment add-on (7% extra premium) covers treatment at home when advised by the treating doctor, including nursing and medical equipment rental.',
        'Exclusions: cosmetic surgery, experimental treatments, hearing aids and spectacles, and treatment outside India.',
      ]],
    ],
  },
  {
    file: 'CriticalIllnessShield.pdf', category: 'PLAN_DOCUMENT', planType: 'CRITICAL_ILLNESS',
    title: 'Critical Illness Shield - Policy Wording',
    sections: [
      ['1. Plan Overview', [
        'Critical Illness Shield pays a lump-sum benefit equal to the full sum insured on the first diagnosis of any of 36 listed critical illnesses. Entry age is 18 to 65 years. Sum insured ranges from Rs 5 lakh to Rs 1 crore. The money can be used for any purpose - treatment, loss of income or household expenses.',
      ]],
      ['2. Illnesses Covered', [
        'The 36 covered illnesses include cancer of specified severity, first heart attack, open chest CABG, stroke resulting in permanent symptoms, kidney failure requiring regular dialysis, major organ or bone marrow transplant, multiple sclerosis, paralysis, coma, blindness, deafness, and Parkinson\'s and Alzheimer\'s disease.',
        'Cancer of specified severity is covered: a malignant tumour with uncontrolled growth and invasion of tissue, confirmed by histopathology. Early-stage and non-invasive cancers (carcinoma in situ) are excluded.',
      ]],
      ['3. Waiting and Survival Periods', [
        'Waiting period: no benefit is paid for any illness diagnosed within 90 days of the policy start date.',
        'Survival period: the insured person must survive for at least 30 days after diagnosis for the benefit to be paid.',
        'Any critical illness that existed before the policy started is permanently excluded.',
      ]],
      ['4. Income Protection Add-on', [
        'The Income protection add-on (12% extra premium) pays an additional monthly amount of 1% of the sum insured for 12 months after a valid critical illness claim.',
      ]],
      ['5. Claim Payment', [
        'Critical illness claims are paid as a lump sum by bank transfer, not cashless. Submit the diagnosis report, histopathology report (for cancer), doctor\'s certificate and KYC documents. The policy ends after the lump sum is paid.',
        'Premiums paid qualify for tax benefits under section 80D of the Income Tax Act.',
      ]],
    ],
  },
  {
    file: 'SuperTopUp.pdf', category: 'PLAN_DOCUMENT', planType: 'TOP_UP',
    title: 'Super Top-Up - Policy Wording',
    sections: [
      ['1. Plan Overview', [
        'Super Top-Up provides high additional cover at a low premium. It pays eligible hospital bills once the total of all claims in a policy year crosses the deductible of Rs 3 lakh. Entry age is 18 to 70 years. Sum insured ranges from Rs 5 lakh to Rs 1 crore, with a term of 1 or 2 years.',
      ]],
      ['2. How the Deductible Works', [
        'The deductible of Rs 3 lakh applies to the aggregate of all hospitalisation bills in a policy year (not per claim). Expenses up to the deductible are paid by the customer or by their base health policy.',
        'Example: if two hospitalisations cost Rs 2 lakh and Rs 4 lakh in the same year (total Rs 6 lakh), Super Top-Up pays Rs 3 lakh.',
        'Super Top-Up works with any base health policy from any insurer, or with no base policy at all.',
      ]],
      ['3. What Is Covered', [
        'In-patient hospitalisation, pre-hospitalisation (30 days), post-hospitalisation (60 days) and day-care procedures, above the deductible.',
        'Cancer treatment and major surgeries are covered above the deductible.',
        'Maternity is not covered under Super Top-Up.',
      ]],
      ['4. Waiting Periods', [
        'Initial waiting period: 30 days for illnesses. Accidental hospitalisation is covered from day 1.',
        'Pre-existing diseases are covered after 3 years of continuous coverage.',
      ]],
      ['5. Add-ons and Exclusions', [
        'Room rent waiver (8% extra premium) removes the room rent limit.',
        'Exclusions: claims below the deductible, cosmetic surgery, and treatment outside India.',
      ]],
    ],
  },
  {
    file: 'ClaimsGuide.pdf', category: 'CLAIMS_GUIDE', planType: null,
    title: 'Health Claims Guide',
    sections: [
      ['1. Types of Claims', [
        'Cashless claim: treatment at a network hospital where SecureLife pays the hospital directly. Reimbursement claim: you pay the hospital and claim the money back. Lump-sum claim: for Critical Illness Shield, the full sum insured is paid on diagnosis.',
      ]],
      ['2. How to Make a Cashless Claim', [
        'Step 1: Show your SecureLife e-card and photo ID at the hospital insurance (TPA) desk.',
        'Step 2: The hospital sends the pre-authorisation form. For planned admissions inform us at least 48 hours in advance; for emergencies within 24 hours of admission.',
        'Step 3: We approve the pre-authorisation within 1 hour (planned) or 30 minutes (emergency).',
        'Step 4: At discharge, the hospital sends the final bill and we settle it directly. You pay only non-covered items and any co-payment.',
      ]],
      ['3. How to Make a Reimbursement Claim', [
        'Submit your claim in the SecureLife app under Claims > File a claim within 30 days of discharge, and upload the documents below. Post-hospitalisation bills can be submitted within 30 days after the post-hospitalisation period ends.',
      ]],
      ['4. Documents Required', [
        'Claim form, discharge summary, final hospital bill with itemised breakup, payment receipts, doctor prescriptions, investigation and diagnostic reports, pharmacy bills, photo ID and cancelled cheque for bank transfer.',
        'For accidents: a copy of the FIR or medico-legal certificate, if applicable. For critical illness: histopathology and specialist diagnosis reports.',
      ]],
      ['5. Claim Status and Timelines', [
        'You can track your claim in the app. Status SUBMITTED means we received it, UNDER REVIEW means our claims team is assessing it, APPROVED means it will be paid, and REJECTED means it was declined with a reason.',
        'Reimbursement claims are settled within 30 days of receiving all documents. Approved amounts are credited to your bank account within 7 working days of approval.',
        'If a claim is rejected you can request a review within 15 days by writing to the grievance team, or approach the Insurance Ombudsman.',
      ]],
    ],
  },
  {
    file: 'CoverageRules.pdf', category: 'COVERAGE_RULES', planType: null,
    title: 'General Coverage Rules',
    sections: [
      ['1. Waiting Periods at a Glance', [
        'Accidents: no waiting period under any SecureLife plan - accidental injuries are covered from day 1.',
        'Initial waiting period: 30 days for illnesses under Health Secure Individual, Family Health Floater, Senior Citizen Care and Super Top-Up. Critical Illness Shield has a 90-day waiting period.',
        'Pre-existing diseases: 1 year under Senior Citizen Care, 2 years under Health Secure Individual, 3 years under Family Health Floater and Super Top-Up. Critical Illness Shield excludes pre-existing critical illnesses permanently.',
        'Maternity: 9 months, only with the Maternity add-on of Family Health Floater.',
      ]],
      ['2. Room Rent and Sub-limits', [
        'Room rent is limited to 1% of the sum insured per day for a normal room and 2% for ICU, unless the Room rent waiver add-on is selected. If a higher room is chosen, associated expenses are reduced proportionately.',
        'Cataract surgery is limited to Rs 50,000 per eye.',
      ]],
      ['3. Portability and Renewal', [
        'All plans offer lifelong renewability. When you port from another insurer, waiting periods already served are credited up to the previous sum insured.',
        'A free-look period of 15 days lets you cancel a new policy for a refund of premium minus stamp duty and medical test costs.',
      ]],
      ['4. Permanent Exclusions', [
        'Cosmetic surgery, self-inflicted injury, war and nuclear risks, treatment for alcohol or drug abuse, experimental treatments, and treatment taken outside India are excluded under all plans.',
      ]],
    ],
  },
  {
    file: 'FAQ.pdf', category: 'FAQ', planType: null,
    title: 'Frequently Asked Questions',
    sections: [
      ['Buying a Policy', [
        'Q: Which plan should I choose for my family? A: Family Health Floater covers up to 6 members under one sum insured and is usually cheaper than separate individual policies.',
        'Q: Which plan covers maternity? A: Only Family Health Floater, with the Maternity add-on, after a 9-month waiting period. Health Secure Individual and Super Top-Up do not cover maternity.',
        'Q: Is there a plan for my parents above 60? A: Senior Citizen Care accepts entry up to age 80 with no medical tests up to Rs 10 lakh cover.',
        'Q: How is my premium calculated? A: From the plan rate, sum insured, the age of the eldest member, number of members, tobacco use, pre-existing diseases, add-ons and policy term, plus 18% GST.',
      ]],
      ['Cover and Waiting Periods', [
        'Q: Which plans cover cancer treatment? A: Hospital treatment for cancer is covered by Health Secure Individual, Family Health Floater, Senior Citizen Care and Super Top-Up (above the deductible). Critical Illness Shield pays a lump sum when cancer of specified severity is diagnosed.',
        'Q: Is there any plan with no waiting period? A: Accidental injuries have no waiting period under every plan. For illnesses, every plan has a waiting period: 30 days for most plans and 90 days for Critical Illness Shield.',
        'Q: When are my pre-existing diseases covered? A: After 1 year under Senior Citizen Care, 2 years under Health Secure Individual and 3 years under Family Health Floater and Super Top-Up.',
      ]],
      ['Payments and Claims', [
        'Q: How do I pay? A: By card, UPI or net banking. We never store your full card number or CVV.',
        'Q: How long does claim settlement take? A: Cashless pre-authorisation within 1 hour; reimbursement within 30 days of receiving all documents.',
        'Q: Can I get tax benefits? A: Yes, health insurance premiums qualify for deduction under section 80D.',
      ]],
    ],
  },
  {
    file: 'KYCAndClaimRules.pdf', category: 'GENERAL', planType: null,
    title: 'KYC Guidelines and Claim Approval Rules',
    sections: [
      ['1. KYC - Who Must Complete It', [
        'Every policyholder must complete KYC (Know Your Customer) verification before a claim can be filed. KYC needs one photo identity proof and one address proof.',
        'Acceptable photo identity proof: Aadhaar card, PAN card, passport, voter ID (EPIC) or driving licence.',
        'Acceptable address proof: Aadhaar card, passport, voter ID, driving licence, an electricity, water, gas or telephone bill, a bank statement, a ration card or a registered rent agreement. Utility bills and bank statements must be less than 3 months old.',
      ]],
      ['2. KYC - How Documents Are Verified', [
        'The name on every KYC document must match the name on the policyholder account, and the date of birth must match the date of birth given at registration. The policyholder must be at least 18 years old.',
        'Aadhaar numbers have 12 digits, do not start with 0 or 1, and must pass the Verhoeff checksum. A PAN has the format AAAAA9999A and the fourth character is P for an individual. An Indian passport number is one letter followed by 7 digits. A voter ID (EPIC) number is 3 letters followed by 7 digits.',
        'Documents must carry the issuer wording, for example Government of India and Unique Identification Authority of India on Aadhaar, or Income Tax Department and Permanent Account Number on a PAN card. Address proofs must show the full address with a 6-digit PIN code.',
        'Document numbers are stored masked so only the last 4 characters are visible. Scanned images that cannot be read automatically are checked manually by the KYC team.',
      ]],
      ['3. Claim Amount Tiers', [
        'Tier 1 - claims up to Rs 1,00,000 (1 lakh): standard review with the documents required for the claim type.',
        'Tier 2 - claims above 1 lakh and up to 5 lakh (Rs 1,00,001 to Rs 5,00,000): senior claims review; a diagnosis or investigation report is also required.',
        'Tier 3 - claims above 5 lakh (more than Rs 5,00,000): medical board review; a diagnosis or investigation report, a specialist doctor certificate and a cancelled cheque are also required.',
      ]],
      ['4. Repeat Claims', [
        'You can claim more than once on the same policy, up to the sum insured. A repeat claim is never refused just because it comes soon after an earlier one.',
        'If a claim was already made on the same policy less than 6 months before the new incident, the new claim is marked for the claims team to check that the same treatment is not being claimed twice.',
        'If the previous claim was between 6 and 10 months before the new incident, the claims team takes a routine look at the claim history.',
        'Claims that were rejected, or that never completed their documents, do not count as previous claims.',
      ]],
    ],
  },
];

function render(doc) {
  return new Promise((resolve, reject) => {
    const pdf = new PDFDocument({ size: 'A4', margins: { top: 60, bottom: 60, left: 60, right: 60 }, bufferPages: true, info: { Title: doc.title, Author: 'SecureLife Health Insurance' } });
    const out = fs.createWriteStream(path.join(OUT, doc.file));
    pdf.pipe(out);
    pdf.font('Helvetica-Bold').fontSize(18).text(doc.title);
    pdf.moveDown(0.3).font('Helvetica').fontSize(9).fillColor('#555').text('SecureLife Health Insurance Ltd. | Version 2026.1 | For customer information').fillColor('#000');
    pdf.moveDown(1);
    doc.sections.forEach(([heading, paras], i) => {
      if (i > 0 && i % 2 === 0) pdf.addPage(); // spread sections over pages so page citations are meaningful
      pdf.font('Helvetica-Bold').fontSize(13).text(heading);
      pdf.moveDown(0.4).font('Helvetica').fontSize(10.5);
      for (const p of paras) pdf.text(p, { align: 'left', lineGap: 2 }).moveDown(0.5);
      pdf.moveDown(0.6);
    });
    const range = pdf.bufferedPageRange();
    for (let i = 0; i < range.count; i += 1) {
      pdf.switchToPage(i);
      pdf.page.margins.bottom = 0; // writing inside the margin would otherwise add a blank page
      pdf.font('Helvetica').fontSize(8).fillColor('#777')
        .text(`SecureLife Health Insurance | ${doc.title} | Page ${i + 1} of ${range.count}`, 60, pdf.page.height - 45, { width: pdf.page.width - 120, align: 'center', lineBreak: false });
    }
    pdf.end();
    out.on('finish', resolve).on('error', reject);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const d of DOCUMENTS) { await render(d); console.log(`generated docs/knowledge-base/${d.file}`); }
  fs.writeFileSync(path.join(OUT, 'manifest.json'), `${JSON.stringify(DOCUMENTS.map(({ file, category, planType }) => ({ file, category, planType })), null, 2)}\n`);
}
