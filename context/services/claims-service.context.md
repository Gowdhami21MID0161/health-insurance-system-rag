# Context Pack — claims-service

**Purpose:** Claim intake, AI claim agent (document analysis + assessment) and adjudication workflow.
**Database:** `ims_claims` · collections `claims`, `counters` (claim number sequence)
**Depends on:** policy-service (`internalGetPurchase`), user-service (`internalGetUser`), knowledge-service (`internalRetrievePassages`, policy wording), notification-service
**Storage:** claim files in Azure Blob container `claim-documents` (or `.data/claim-documents` locally) · `src/storage.js`
**AI:** `src/ai/llm.js` (Azure OpenAI / OpenAI / none) · `ai/documentAnalyzer.js` · `ai/claimAssessor.js`

## State machine (`domain/stateMachine.js`) — BR-12
```
DOCUMENTS_PENDING ──AI assessment (ELIGIBLE | NOT_ELIGIBLE)──▶ SUBMITTED ──review──▶ UNDER_REVIEW ──approve──▶ APPROVED (terminal)
   ▲   │ NEEDS_MORE_INFO stays here                               │                      │
   └───┘                                                          └──────reject──────────┴──reject──▶ REJECTED (terminal)
```
## Claim agent (CL-13, AD-12)
- BR-22 `domain/requiredDocuments.js`: required/recommended document types per claim type; assessment refused until all required types are uploaded.
- BR-23 `domain/documentRules.js` + `domain/documentExtractor.js`: PDF/JPEG/PNG by magic bytes, ≤ 10 MB, ≤ 15 per claim, owner only, DOCUMENTS_PENDING only; IDs masked to last 4 before storage or any model call; rule-based extraction always runs, the LLM refines it and reads images.
- BR-24 `domain/assessment.js`: the decision and payable amount come only from deterministic checks; `ai/claimAssessor.js` adds RAG policy wording and an LLM explanation + concerns, never a different decision. AI never approves/rejects. The steps run as a LangGraph StateGraph (`ai/claimGraph.js`, ADR-0006): rules -> policy_evidence -> explain -> validate | rule_summary; `ai/llm.js` uses LangChain AzureChatOpenAI/ChatOpenAI.

## Invariants
- BR-10 own ACTIVE purchase, incident date within coverage and not in the future.
- BR-11 amount ≤ sumInsured − Σ approvedAmount on that purchase.
- BR-13 reject needs reason ≥ 10 chars; 0 < approvedAmount ≤ amount.
- BR-14 every transition appends a timeline entry (actor, role, time, note) and notifies the customer.
- Optimistic concurrency (`optimisticConcurrency: true`) prevents two admins deciding the same claim.

## Operations

<!-- AUTO-GENERATED:operations START (npm run context:sync) -->

Spec: `specs/openapi/claims.openapi.yaml` (v1.3.0)

| operationId | Endpoint | Access | Requirements | Rules |
|---|---|---|---|---|
| `listMyClaims` | `GET /api/v1/claims` | CUSTOMER | CL-10 | — |
| `submitClaim` | `POST /api/v1/claims` | CUSTOMER | CL-09, CL-13 | BR-10, BR-11, BR-14, BR-22, BR-26, BR-27 |
| `claimPrecheck` | `GET /api/v1/claims/precheck` | CUSTOMER | CL-13 | BR-10, BR-11, BR-22, BR-26, BR-27 |
| `getMyClaim` | `GET /api/v1/claims/{id}` | CUSTOMER | CL-10 | — |
| `updateMyClaim` | `PATCH /api/v1/claims/{id}` | CUSTOMER | CL-15 | BR-10, BR-11, BR-14, BR-32 |
| `reopenMyClaim` | `POST /api/v1/claims/{id}/reopen` | CUSTOMER | CL-15 | BR-12, BR-14, BR-32 |
| `uploadClaimDocument` | `POST /api/v1/claims/{id}/documents` | CUSTOMER | CL-13 | BR-10, BR-23 |
| `getMyClaimDocument` | `GET /api/v1/claims/{id}/documents/{docId}` | CUSTOMER | CL-13 | — |
| `removeClaimDocument` | `DELETE /api/v1/claims/{id}/documents/{docId}` | CUSTOMER | CL-13 | BR-23 |
| `assessMyClaim` | `POST /api/v1/claims/{id}/assess` | CUSTOMER | CL-13 | BR-10, BR-12, BR-14, BR-22, BR-24, BR-27, BR-28, BR-31 |
| `adminListClaims` | `GET /api/v1/admin/claims` | ADMIN | AD-05 | — |
| `adminClaimInsights` | `GET /api/v1/admin/claims/insights` | ADMIN | AD-14 | BR-27, BR-28, BR-29 |
| `adminTrainApprovalModel` | `POST /api/v1/admin/claims/model/train` | ADMIN | AD-14 | BR-29 |
| `adminGetClaim` | `GET /api/v1/admin/claims/{id}` | ADMIN | AD-05, AD-12 | — |
| `adminGetClaimDocument` | `GET /api/v1/admin/claims/{id}/documents/{docId}` | ADMIN | AD-12 | — |
| `adminReassessClaim` | `POST /api/v1/admin/claims/{id}/assess` | ADMIN | AD-12 | BR-24 |
| `startClaimReview` | `POST /api/v1/admin/claims/{id}/review` | ADMIN | AD-05 | BR-12, BR-14 |
| `approveClaim` | `POST /api/v1/admin/claims/{id}/approve` | ADMIN | AD-06 | BR-12, BR-13, BR-14 |
| `rejectClaim` | `POST /api/v1/admin/claims/{id}/reject` | ADMIN | AD-07 | BR-12, BR-13, BR-14 |
| `claimReport` | `GET /api/v1/admin/reports/claims` | ADMIN | AD-09 | — |
| `internalClaimsQueue` | `GET /internal/claims/queue` | internal | NFR-02, AD-15 | BR-35 |
| `internalListUserClaims` | `GET /internal/users/{userId}/claims` | internal | NFR-02, CL-16 | BR-33 |
| `internalGetClaimByNumber` | `GET /internal/claims/by-number/{claimNumber}` | internal | NFR-02, CL-16 | BR-33 |

<!-- AUTO-GENERATED:operations END -->

## Tiers, repeat claims, approval model (BR-26..29, BR-31)
- BR-26: `kycCheck` in `domain/assessment.js`; `submitClaim` refuses when `kycStatus !== VERIFIED`.
- BR-27: `amountTier` / `requiredDocumentsFor(type, uploaded, amount)` in `domain/requiredDocuments.js` (tier 2 adds DIAGNOSTIC_REPORT, tier 3 adds DIAGNOSTIC_REPORT + DOCTOR_CERTIFICATE + CANCELLED_CHEQUE).
- BR-28: `claimHistoryCheck` - previous SUBMITTED / UNDER_REVIEW / APPROVED claim on the same policy < 6 months before the incident = WARN (check it is not the same treatment claimed twice), 6-10 months = WARN (routine look); never NOT_ELIGIBLE on its own.
- BR-29: `domain/approvalModel.js` (pure logistic regression + seeded historical dataset + patterns) and `ai/approvalService.js` (in-memory model, retrained from history + decided claims). `aiAssessment.approvalModel` / `modelFeatures` are stripped from customer views. Insights: `adminClaimInsights`, `adminTrainApprovalModel`.
- BR-31: `groundedValue` (model-read document fields must appear in the text) and `unsupportedFigures` (model summaries / concerns may only contain figures present in the facts).
