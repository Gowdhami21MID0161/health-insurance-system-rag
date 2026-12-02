# Context Pack — payment-service

**Purpose:** Collect premiums via a gateway adapter (`domain/gateway.js`, mock PSP by default).
**Database:** `ims_payments` · collection `payments`
**Depends on:** policy-service (`internalGetPurchase`, `internalActivatePurchase`), notification-service

## Invariants
- BR-08 amount = purchase.totalPremium (server-side). `Idempotency-Key` header is mandatory; unique `(userId, idempotencyKey)`; at most one SUCCESS payment per purchase (partial unique index).
- BR-15 PCI minimisation: only `cardBrand` + `cardLast4`. Schema is `strict: 'throw'` and has no PAN/CVV fields. Raw card data only exists in memory during `gateway.charge()`.
- If activation fails after a successful charge, set `reconciliationRequired = true` — never lose a captured payment.

## Sandbox triggers (MockGateway)
- Card ending `0002` → declined · UPI id starting with `fail` → declined · Test success card `4111 1111 1111 1111`.

## Operations

<!-- AUTO-GENERATED:operations START (npm run context:sync) -->

Spec: `specs/openapi/payment.openapi.yaml` (v1.0.0)

| operationId | Endpoint | Access | Requirements | Rules |
|---|---|---|---|---|
| `listMyPayments` | `GET /api/v1/payments` | CUSTOMER | CL-07 | — |
| `makePayment` | `POST /api/v1/payments` | CUSTOMER | CL-07 | BR-08, BR-09, BR-15 |
| `getMyPayment` | `GET /api/v1/payments/{id}` | CUSTOMER | CL-07 | — |
| `adminListPayments` | `GET /api/v1/admin/payments` | ADMIN | AD-04 | — |
| `paymentReport` | `GET /api/v1/admin/reports/payments` | ADMIN | AD-09, AD-04 | — |

<!-- AUTO-GENERATED:operations END -->
