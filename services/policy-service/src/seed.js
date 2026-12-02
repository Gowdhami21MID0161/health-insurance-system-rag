import { Policy } from './models/Policy.js';

// Health insurance catalog (the only line of business this insurer sells).
export const SEED_POLICIES = [
  {
    code: 'HL-INDIVIDUAL', name: 'Health Secure Individual', category: 'INDIVIDUAL',
    description: 'Comprehensive health cover for one adult with cashless hospitalisation at 10,000+ network hospitals.',
    features: ['Cashless hospitalisation', 'Pre & post hospitalisation (60/180 days)', 'Day-care procedures', 'Free annual health check-up', 'No-claim bonus up to 100%', 'Ambulance cover up to ₹5,000'],
    exclusions: ['Cosmetic surgery', 'Self-inflicted injuries', 'Pre-existing diseases in first 2 years', 'Maternity in first 9 months'],
    ratePerThousand: 12, minSumInsured: 300000, maxSumInsured: 10000000, termOptions: [1, 2, 3], minAge: 18, maxAge: 65,
    addOns: [
      { code: 'ROOM_UPGRADE', name: 'Room rent waiver', description: 'No room-rent capping', loadingPct: 8 },
      { code: 'OPD', name: 'OPD cover', description: 'Doctor consultations, diagnostics and pharmacy', loadingPct: 10 },
      { code: 'RESTORE', name: 'Sum insured restore', description: '100% cover restored once a year after exhaustion', loadingPct: 6 },
    ],
  },
  {
    code: 'HL-FAMILY', name: 'Family Health Floater', category: 'FAMILY_FLOATER',
    description: 'One shared sum insured for you, your spouse, children and parents (up to 6 members) on a single policy.',
    features: ['Covers up to 6 family members', 'Cashless hospitalisation', 'New-born baby cover from day 1', 'Day-care procedures', 'No-claim bonus up to 100%'],
    exclusions: ['Cosmetic surgery', 'Pre-existing diseases in first 3 years', 'Infertility treatment'],
    ratePerThousand: 10, minSumInsured: 500000, maxSumInsured: 20000000, termOptions: [1, 2, 3], minAge: 18, maxAge: 65,
    addOns: [
      { code: 'MATERNITY', name: 'Maternity cover', description: 'Delivery and new-born expenses up to ₹75,000', loadingPct: 15 },
      { code: 'OPD', name: 'OPD cover', description: 'Out-patient consultations for the family', loadingPct: 10 },
      { code: 'RESTORE', name: 'Sum insured restore', description: 'Cover restored once a year after exhaustion', loadingPct: 6 },
    ],
  },
  {
    code: 'HL-SENIOR', name: 'Senior Citizen Care', category: 'SENIOR_CITIZEN',
    description: 'Health insurance designed for people aged 60 to 80, with no pre-policy medical tests up to ₹10 lakh.',
    features: ['Entry up to age 80', 'No medical tests up to ₹10 lakh', 'Pre-existing diseases covered after 1 year', 'Domiciliary treatment', 'Annual health check-up'],
    exclusions: ['Cosmetic surgery', 'Experimental treatments', '20% co-payment on every claim'],
    ratePerThousand: 9, minSumInsured: 300000, maxSumInsured: 2500000, termOptions: [1, 2], minAge: 60, maxAge: 80,
    addOns: [
      { code: 'CO_PAY_WAIVER', name: 'Co-payment waiver', description: 'Removes the 20% co-payment', loadingPct: 18 },
      { code: 'HOME_CARE', name: 'Home care treatment', description: 'Treatment at home when advised by a doctor', loadingPct: 7 },
    ],
  },
  {
    code: 'HL-CRITICAL', name: 'Critical Illness Shield', category: 'CRITICAL_ILLNESS',
    description: 'Pays a lump sum on first diagnosis of any of 36 critical illnesses such as cancer, heart attack and stroke.',
    features: ['Lump-sum payout on diagnosis', '36 critical illnesses covered', 'Use the money for any purpose', 'Tax benefit under section 80D'],
    exclusions: ['Illness diagnosed within the 90-day waiting period', 'Pre-existing critical illness', 'Survival period of less than 30 days'],
    ratePerThousand: 4, minSumInsured: 500000, maxSumInsured: 10000000, termOptions: [1, 2, 3], minAge: 18, maxAge: 65,
    addOns: [{ code: 'INCOME_GUARD', name: 'Income protection', description: 'Monthly payout for 12 months after diagnosis', loadingPct: 12 }],
  },
  {
    code: 'HL-TOPUP', name: 'Super Top-Up', category: 'TOP_UP',
    description: 'Low-cost extra cover that pays hospital bills above a ₹3 lakh deductible, on top of your existing health policy.',
    features: ['Very low premium for high cover', 'Deductible of ₹3 lakh per year (aggregate)', 'Works with any base health policy', 'Day-care procedures'],
    exclusions: ['Claims below the deductible', 'Cosmetic surgery', 'Pre-existing diseases in first 3 years'],
    ratePerThousand: 2.5, minSumInsured: 500000, maxSumInsured: 10000000, termOptions: [1, 2], minAge: 18, maxAge: 70,
    addOns: [{ code: 'ROOM_UPGRADE', name: 'Room rent waiver', description: 'No room-rent capping', loadingPct: 8 }],
  },
];

// Demo plans from the earlier multi-line version (life/motor/travel/home); removed on start.
const LEGACY_DEMO_CODES = ['HL-SECURE', 'LF-TERM', 'MT-SHIELD', 'TR-GLOBE', 'HM-SAFE'];

export async function seedCatalog(logger) {
  if (process.env.SEED_DATA === 'false') return;
  const removed = await Policy.deleteMany({ code: { $in: LEGACY_DEMO_CODES } });
  if (removed.deletedCount) logger.info({ count: removed.deletedCount }, 'Removed non-health demo plans');
  let added = 0;
  for (const plan of SEED_POLICIES) {
    if (!(await Policy.exists({ code: plan.code }))) { await Policy.create(plan); added += 1; }
  }
  if (added) logger.info({ count: added }, 'Seeded health insurance catalog');
}
