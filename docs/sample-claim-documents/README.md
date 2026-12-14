# Sample claim and KYC documents

Generated 2026-12-10 for **Gowdhami**, date of birth **10/12/2002**, admission 10/12/2026 (`--days-ago 0`), discharge 10/12/2026.

All names of hospitals, doctors, banks, ID numbers and addresses are **fictitious** test data.

## Regenerate with your own details

The name and date of birth must match the **customer account** (profile name and date of birth), otherwise the KYC verification and the claim identity checks will fail.

```
npm run claims:samples -- --name "Your Full Name" --dob DD/MM/YYYY --gender female --days-ago 0
```

- `--name` (default `Ravi Kumar`) - patient / holder name on every document. The PAN 5th letter is the first letter of the surname.
- `--dob` (default `15/05/1990`) - date of birth on the KYC documents (DD/MM/YYYY); ages on medical documents are derived from it.
- `--gender` (default `male`) - `male`, `female` or `other`; printed on Aadhaar, passport, voter ID and as Age / Sex on medical documents.
- `--days-ago` (default `0`) - admission / diagnosis date = today minus N days; discharge = today.

## Policy prerequisites (read before filing)

- **Accidents are covered from day 1.** Illness scenarios need a policy **older than 30 days** (initial waiting period), otherwise the AI says NOT ELIGIBLE. For testing, use a policy whose start date is more than 30 days before the admission date.
- **Critical illness** claims need the **Critical Illness** plan (any other plan: NOT ELIGIBLE), a policy that was older than **90 days** at diagnosis, and the benefit is paid only after a **30-day survival period** - generate with `--days-ago 30` (or more) to get ELIGIBLE, otherwise the result is NEEDS_MORE_INFO.
- **Maternity** needs the **Family Health Floater** plan with the **Maternity add-on** and a policy older than **270 days** (cap Rs 75,000).
- **OPD** needs the **OPD cover add-on**.
- **Cataract** (and hernia, joint replacement, kidney stones) has a **2-year** waiting period on Individual / Family Floater plans; cataract is capped at Rs 50,000 per eye.
- You can claim **more than once on the same policy**. A second claim within **6 months** of a previous one is still assessed normally; it only shows a **warning** for the claims team to check the same treatment is not claimed twice (within 10 months: a routine look at the history). It never makes the claim NOT ELIGIBLE on its own.
- The claim amount must fit within the **remaining sum insured**.
- Larger claims need extra documents: **Tier 1** (up to Rs 1,00,000) standard documents; **Tier 2** (Rs 1,00,001 - Rs 5,00,000) also a diagnosis / investigation report; **Tier 3** (above Rs 5,00,000) also a diagnosis report, a specialist doctor's certificate and a cancelled cheque.

## KYC documents (`kyc/`)

Upload these in the KYC section of the customer profile. Every identity document carries `Name:` and `Date of Birth:` lines; address-proof bills carry `Name:` and `Address:` only.

| File | Upload as | Key details | Expected result |
|---|---|---|---|
| `aadhaar-card.pdf` | Aadhaar (identity + address) | Aadhaar No 2345 6789 1238 (valid Verhoeff), urban address 560038 | VERIFIED |
| `aadhaar-card-rural.pdf` | Aadhaar (identity + rural address) | Aadhaar No 3456 7891 2342 (valid Verhoeff), village address 562117 | VERIFIED |
| `pan-card.pdf` | PAN card (identity) | PAN ABCPG1234L (4th letter P = individual, 5th letter = surname initial) | VERIFIED |
| `passport.pdf` | Passport (identity + address) | Passport No letter + 7 digits, place of issue Bengaluru, address 560038 | VERIFIED |
| `voter-id.pdf` | Voter ID / EPIC (identity + address) | EPIC No ABC1234567, address 560038 | VERIFIED |
| `driving-licence.pdf` | Driving licence (identity + address) | DL No KA01 20110012345, address 560038 | VERIFIED |
| `address-proof-urban-electricity-bill.pdf` | Address proof (utility bill, urban) | BESCOM bill dated today, Whitefield address 560066 | VERIFIED (address) |
| `address-proof-rural-ration-card.pdf` | Address proof (ration card, rural) | Ration card, Kodihalli village address 562117 | VERIFIED (address) |
| `invalid/aadhaar-bad-checksum.pdf` | Aadhaar | Aadhaar No 2345 6789 1230 fails Verhoeff | REJECTED - Aadhaar number fails the Verhoeff checksum |
| `invalid/pan-wrong-format.pdf` | PAN card | PAN ABC1234567 | REJECTED - PAN is not in AAAPA9999A format |
| `invalid/aadhaar-name-mismatch.pdf` | Aadhaar | Valid number, Name: Someone Else | REJECTED - name on the document does not match the account |
| `invalid/random-letter.pdf` | Any KYC type | Plain letter, no ID keywords | REJECTED - not an identity document |

## Claim scenarios

Incident date to enter = admission date **10/12/2026** for every scenario, except the three `critical-illness-*` folders: they were generated with `--days-ago 1`, so enter the diagnosis date **09/12/2026**. The photo ID in every folder is an Aadhaar with a valid number for Gowdhami. Files marked *optional* can be left out.

| Folder | Claim type | Amount to enter | Incident date | Tier | Files -> upload slot | Expected AI outcome |
|---|---|---|---|---|---|---|
| `accident-hospitalisation` | HOSPITALIZATION | Rs 48,500 | 10/12/2026 | 1 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-discharge-summary.pdf` -> Discharge summary<br>`3-final-hospital-bill.pdf` -> Final hospital bill | ELIGIBLE - accidental injury is covered from day 1; bill total matches the claim. |
| `dengue-hospitalisation` | HOSPITALIZATION | Rs 62,000 | 10/12/2026 | 1 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-discharge-summary.pdf` -> Discharge summary<br>`3-final-hospital-bill.pdf` -> Final hospital bill<br>`4-diagnostic-report-optional.pdf` -> Diagnosis / investigation reports *(optional)* | ELIGIBLE once the policy is older than 30 days (illness). On a policy younger than 30 days: NOT ELIGIBLE (initial waiting period). |
| `appendicitis-surgery` | HOSPITALIZATION | Rs 95,000 | 10/12/2026 | 1 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-discharge-summary.pdf` -> Discharge summary<br>`3-final-hospital-bill.pdf` -> Final hospital bill | ELIGIBLE once the policy is older than 30 days (illness). |
| `pneumonia-hospitalisation` | HOSPITALIZATION | Rs 54,000 | 10/12/2026 | 1 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-discharge-summary.pdf` -> Discharge summary<br>`3-final-hospital-bill.pdf` -> Final hospital bill<br>`4-diagnostic-report.pdf` -> Diagnosis / investigation reports *(optional)* | ELIGIBLE once the policy is older than 30 days (illness). |
| `day-care-cataract` | DAY_CARE | Rs 65,000 | 10/12/2026 | 1 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-discharge-summary.pdf` -> Discharge summary<br>`3-final-hospital-bill.pdf` -> Final hospital bill | Amount LIMITED to Rs 50,000 (cataract cap per eye). Cataract has a 2-year waiting period on Individual / Family Floater plans -> NOT ELIGIBLE on a policy younger than 730 days; on Senior Citizen Care it is eligible (20% co-pay -> Rs 40,000 unless the co-pay waiver add-on). |
| `pre-post-hospitalisation` | PRE_POST_HOSPITALIZATION | Rs 12,400 | 10/12/2026 | 1 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-prescription.pdf` -> Doctor prescription<br>`3-final-hospital-bill.pdf` -> Final hospital bill<br>`4-pharmacy-bill.pdf` -> Pharmacy bills *(optional)* | ELIGIBLE once the policy is older than 30 days; hospital bill Rs 7,900 + pharmacy bill Rs 4,500 = Rs 12,400 claimed. |
| `maternity-delivery` | MATERNITY | Rs 70,000 | 10/12/2026 | 1 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-discharge-summary.pdf` -> Discharge summary<br>`3-final-hospital-bill.pdf` -> Final hospital bill | ELIGIBLE only on Family Health Floater with the Maternity add-on and a policy older than 270 days (cap Rs 75,000). Any other plan: NOT ELIGIBLE. |
| `critical-illness-heart-attack` | CRITICAL_ILLNESS | Rs 4,50,000 | 09/12/2026 | 2 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-diagnostic-report.pdf` -> Diagnosis / investigation reports<br>`3-doctor-certificate.pdf` -> Specialist doctor's certificate<br>`4-discharge-summary-optional.pdf` -> Discharge summary *(optional)* | ELIGIBLE (lump sum, capped at the sum insured) on the Critical Illness plan, if the policy was older than 90 days at diagnosis AND 30+ days have passed since diagnosis (generate with --days-ago 30 or more; otherwise NEEDS_MORE_INFO - survival period). Any other plan: NOT ELIGIBLE. |
| `critical-illness-cancer` | CRITICAL_ILLNESS | Rs 8,00,000 | 09/12/2026 | 3 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-diagnostic-report.pdf` -> Diagnosis / investigation reports<br>`3-doctor-certificate.pdf` -> Specialist doctor's certificate<br>`4-cancelled-cheque.pdf` -> Cancelled cheque | Tier 3: ELIGIBLE on the Critical Illness plan (sum insured at least Rs 8,00,000), policy older than 90 days at diagnosis and 30+ days since diagnosis (use --days-ago 30+). Cancelled cheque included for the Tier 3 requirement. |
| `critical-illness-stroke` | CRITICAL_ILLNESS | Rs 3,00,000 | 09/12/2026 | 2 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-diagnostic-report.pdf` -> Diagnosis / investigation reports<br>`3-doctor-certificate.pdf` -> Specialist doctor's certificate | Tier 2: ELIGIBLE on the Critical Illness plan if the policy was older than 90 days at diagnosis and 30+ days have passed since diagnosis (use --days-ago 30+). |
| `opd-consultation` | OPD | Rs 1,800 | 10/12/2026 | 1 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-prescription.pdf` -> Doctor prescription<br>`3-final-hospital-bill.pdf` -> Final hospital bill | ELIGIBLE only with the OPD cover add-on (and a policy older than 30 days). Without the add-on: NOT ELIGIBLE. |
| `ambulance-accident` | AMBULANCE | Rs 4,500 | 10/12/2026 | 1 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-ambulance-bill.pdf` -> Ambulance bill<br>`3-discharge-summary.pdf` -> Discharge summary | ELIGIBLE - road ambulance after an accident, Rs 4,500 is within the Rs 5,000 ambulance limit. |
| `tier2-multiple-fractures` | HOSPITALIZATION | Rs 2,75,000 | 10/12/2026 | 2 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-discharge-summary.pdf` -> Discharge summary<br>`3-final-hospital-bill.pdf` -> Final hospital bill<br>`4-diagnostic-report.pdf` -> Diagnosis / investigation reports | Tier 2: ELIGIBLE - accident (no waiting period), diagnostic report included as required above Rs 1,00,000. |
| `tier3-polytrauma` | HOSPITALIZATION | Rs 6,50,000 | 10/12/2026 | 3 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-discharge-summary.pdf` -> Discharge summary<br>`3-final-hospital-bill.pdf` -> Final hospital bill<br>`4-diagnostic-report.pdf` -> Diagnosis / investigation reports<br>`5-doctor-certificate.pdf` -> Specialist doctor's certificate<br>`6-cancelled-cheque.pdf` -> Cancelled cheque | Tier 3: ELIGIBLE - accident (no waiting period), diagnostic report + specialist certificate + cancelled cheque included as required above Rs 5,00,000 (sum insured must be at least Rs 6,50,000). |
| `cosmetic-surgery` | HOSPITALIZATION | Rs 85,000 | 10/12/2026 | 1 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-discharge-summary.pdf` -> Discharge summary<br>`3-final-hospital-bill.pdf` -> Final hospital bill | NOT ELIGIBLE - cosmetic surgery is a permanent exclusion. |
| `incomplete-bill` | HOSPITALIZATION | Rs 60,000 | 10/12/2026 | 1 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-discharge-summary.pdf` -> Discharge summary<br>`3-final-hospital-bill.pdf` -> Final hospital bill | ELIGIBLE but the estimate is LIMITED to the Rs 20,000 bill total (Rs 60,000 claimed). |
| `wrong-document` | HOSPITALIZATION | Rs 27,500 | 10/12/2026 | 1 | `1-photo-id-proof.pdf` -> Photo ID proof<br>`2-discharge-summary.pdf` -> Discharge summary *(deliberately a bill)*<br>`3-final-hospital-bill.pdf` -> Final hospital bill | NEEDS_MORE_INFO - the file uploaded as the discharge summary is actually a hospital bill. |

## Notes

- Documents use one `Label: value` per line so the rule-based extractor (used when no language model is configured) reads the patient name, dates, hospital, doctor, diagnosis and bill totals (`Grand Total (Rs)` / `Net Payable (Rs)`).
- `pre-post-hospitalisation`: the claim amount is the hospital bill plus the pharmacy bill.
- `critical-illness-*`: the amount is a lump sum, so no hospital bill is needed.
- `wrong-document`: re-upload `3-final-hospital-bill.pdf` with a real discharge summary (e.g. from `accident-hospitalisation`) to see the claim move on.
