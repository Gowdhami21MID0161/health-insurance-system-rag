# Context Pack — claims-service

**Purpose:** Claim intake and adjudication workflow.
**Database:** `ims_claims` · collections `claims`, `counters` (claim number sequence)
**Depends on:** policy-service (`internalGetPurchase`), notification-service

## State machine (`domain/stateMachine.js`) — BR-12
```
SUBMITTED ──review──▶ UNDER_REVIEW ──approve──▶ APPROVED (terminal)
    │                      │
    └──────reject──────────┴──reject──▶ REJECTED (terminal)
```
## Invariants
- BR-10 own ACTIVE purchase, incident date within coverage and not in the future.
- BR-11 amount ≤ sumInsured − Σ approvedAmount on that purchase.
- BR-13 reject needs reason ≥ 10 chars; 0 < approvedAmount ≤ amount.
- BR-14 every transition appends a timeline entry (actor, role, time, note) and notifies the customer.
- Optimistic concurrency (`optimisticConcurrency: true`) prevents two admins deciding the same claim.

## Operations

<!-- AUTO-GENERATED:operations START (npm run context:sync) -->

Spec: `specs/openapi/claims.openapi.yaml` (v1.0.0)

| operationId | Endpoint | Access | Requirements | Rules |
|---|---|---|---|---|
| `listMyClaims` | `GET /api/v1/claims` | CUSTOMER | CL-10 | — |
| `submitClaim` | `POST /api/v1/claims` | CUSTOMER | CL-09 | BR-10, BR-11, BR-14 |
| `getMyClaim` | `GET /api/v1/claims/{id}` | CUSTOMER | CL-10 | — |
| `adminListClaims` | `GET /api/v1/admin/claims` | ADMIN | AD-05 | — |
| `adminGetClaim` | `GET /api/v1/admin/claims/{id}` | ADMIN | AD-05 | — |
| `startClaimReview` | `POST /api/v1/admin/claims/{id}/review` | ADMIN | AD-05 | BR-12, BR-14 |
| `approveClaim` | `POST /api/v1/admin/claims/{id}/approve` | ADMIN | AD-06 | BR-12, BR-13, BR-14 |
| `rejectClaim` | `POST /api/v1/admin/claims/{id}/reject` | ADMIN | AD-07 | BR-12, BR-13, BR-14 |
| `claimReport` | `GET /api/v1/admin/reports/claims` | ADMIN | AD-09 | — |

<!-- AUTO-GENERATED:operations END -->
