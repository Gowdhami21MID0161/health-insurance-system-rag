# Context Pack — policy-service

**Purpose:** Product catalog (policies) and the customer policy lifecycle (purchases).
**Database:** `ims_policies` · collections `policies`, `purchases`
**Depends on:** premium-service (`internalGetQuote`), notification-service
**Depended on by:** premium-service (`internalGetPolicy`), payment-service (`internalGetPurchase`, `internalActivatePurchase`), claims-service (`internalGetPurchase`)

## Invariants
- BR-04 customers only see/buy `ACTIVE` policies. Admin "delete" = retire (soft delete), never hard delete.
- BR-07 purchase requires an unexpired quote owned by the caller; a quote can be purchased once (unique `quoteId`).
- BR-05 `totalPremium` on a purchase is copied from the quote — never from the request body.
- BR-09 activation is an atomic conditional update `PENDING_PAYMENT → ACTIVE`, idempotent for the same `paymentId`.

## Gotchas
- Purchases are owner-scoped: always query with `userId: req.user.id` on customer endpoints.

## Operations

<!-- AUTO-GENERATED:operations START (npm run context:sync) -->

Spec: `specs/openapi/policy.openapi.yaml` (v1.0.0)

| operationId | Endpoint | Access | Requirements | Rules |
|---|---|---|---|---|
| `listPolicies` | `GET /api/v1/policies` | public | CL-03 | BR-04 |
| `getPolicy` | `GET /api/v1/policies/{id}` | public | CL-04 | BR-04 |
| `adminListPolicies` | `GET /api/v1/admin/policies` | ADMIN | AD-02 | — |
| `createPolicy` | `POST /api/v1/admin/policies` | ADMIN | AD-02 | — |
| `updatePolicy` | `PUT /api/v1/admin/policies/{id}` | ADMIN | AD-02 | — |
| `retirePolicy` | `DELETE /api/v1/admin/policies/{id}` | ADMIN | AD-02 | — |
| `listMyPurchases` | `GET /api/v1/purchases` | CUSTOMER | CL-08 | — |
| `createPurchase` | `POST /api/v1/purchases` | CUSTOMER | CL-06 | BR-04, BR-07 |
| `getMyPurchase` | `GET /api/v1/purchases/{id}` | CUSTOMER | CL-08 | — |
| `adminListPurchases` | `GET /api/v1/admin/purchases` | ADMIN | AD-03, AD-09 | — |
| `policyReport` | `GET /api/v1/admin/reports/policies` | ADMIN | AD-09 | — |
| `internalGetPolicy` | `GET /internal/policies/{id}` | internal | NFR-02 | — |
| `internalGetPurchase` | `GET /internal/purchases/{id}` | internal | NFR-02 | — |
| `internalGetPurchaseByNumber` | `GET /internal/purchases/by-number/{policyNumber}` | internal | NFR-02, CL-16 | BR-33 |
| `internalListUserPurchases` | `GET /internal/users/{userId}/purchases` | internal | CL-12, NFR-02 | BR-20 |
| `internalActivatePurchase` | `POST /internal/purchases/{id}/activate` | internal | CL-07 | BR-09 |

<!-- AUTO-GENERATED:operations END -->
