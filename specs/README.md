# Specifications — the Source of Truth

In this system **specs are written first and code is derived from them**. Nothing
ships unless the Harness Verification Layer proves the code still matches.

```
specs/
├── requirements/
│   ├── requirements.yaml     # Functional requirements (CL-xx client, AD-xx admin, NFR-xx)
│   └── business-rules.yaml   # Domain invariants (BR-xx) — each must be covered by a harness test
└── openapi/
    └── <service>.openapi.yaml  # One HTTP contract per microservice
```

## Traceability chain

```
Requirement (CL-06) ──x-requirements──▶ Operation (createPurchase)
        │                                     │ operationId
        ▼                                     ▼
Business rule (BR-07) ──referenced in──▶ Harness test  ◀── Handler (handlers.createPurchase)
```

## OpenAPI extensions used

| Extension          | Meaning                                                                 |
|--------------------|-------------------------------------------------------------------------|
| `x-requirements`   | Requirement ids this operation fulfils (checked by `traceability`)      |
| `x-roles`          | Roles allowed (`CUSTOMER`, `ADMIN`). Enforced at runtime by `@ims/common` |
| `x-business-rules` | BR ids enforced inside the operation                                     |

## Security conventions

* `security: []` → public
* `security: [{ bearerAuth: [] }]` → JWT required
* `security: [{}, { bearerAuth: [] }]` → JWT optional
* `security: [{ internalKey: [] }]` → service-to-service only (never routed by the gateway)

## Change process (SDD loop)

1. Edit the requirement / rule / OpenAPI file in a PR.
2. Run `npm run harness:spec` — the drift check now fails, listing the handlers to add/remove.
3. Implement (human or AI agent, primed with `context/`).
4. `npm run harness` must be green before merge (CI gate).
