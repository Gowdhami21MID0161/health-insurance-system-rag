# Context Pack — premium-service

**Purpose:** Rating engine. The only component allowed to compute premiums (BR-05).
**Database:** `ims_premiums` · collection `quotes` (TTL index purges a day after expiry)
**Depends on:** policy-service (`internalGetPolicy` for rating parameters)
**Depended on by:** policy-service (`internalGetQuote`)

## Rating formula (`domain/engine.js#calculatePremium`)
```
base    = sumInsured / 1000 × ratePerThousand
annual  = base × ageFactor(eldest member age) + family-floater loading (45% × extra members)
          + smoker 25% + PED loading (by plan type) + Σ addOn.loadingPct × base
net     = annual × termYears × (1 − termDiscountPct)
total   = net + 18% GST
```
## Invariants
- BR-06 eligibility (age, SI range, term options, known add-ons, members > 1 only on FAMILY_FLOATER, max 6) is checked before rating.
- BR-07 quote TTL 30 minutes; anonymous quotes (no JWT) cannot be purchased.
- The engine is pure and deterministic — keep it free of I/O so the harness can test it exhaustively.

## Operations

<!-- AUTO-GENERATED:operations START (npm run context:sync) -->

Spec: `specs/openapi/premium.openapi.yaml` (v1.0.0)

| operationId | Endpoint | Access | Requirements | Rules |
|---|---|---|---|---|
| `calculateQuote` | `POST /api/v1/premiums/quote` | optional | CL-05 | BR-04, BR-05, BR-06, BR-07 |
| `getQuote` | `GET /api/v1/premiums/quotes/{id}` | any user | CL-05 | — |
| `internalGetQuote` | `GET /internal/quotes/{id}` | internal | NFR-02, CL-06 | — |

<!-- AUTO-GENERATED:operations END -->
