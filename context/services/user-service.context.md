# Context Pack — user-service

**Purpose:** Identity provider and customer registry. Issues JWT access tokens (HS256, 15 min) and rotating refresh tokens (7 days, stored as SHA-256 hashes).
**Database:** `ims_users` · collection `users`
**Depends on:** notification-service (welcome / account-status notifications, best effort)
**Depended on by:** all services (JWT verification via shared secret), notification-service (`internalGetUser` for email/phone)

## Invariants you must preserve
- BR-01 password policy (`domain/rules.js#passwordViolations`), bcrypt cost 12, never return `passwordHash`.
- BR-02 lockout after 5 failures / 15 min; BR-03 blocked users cannot log in or refresh, and blocking revokes refresh tokens.
- Login responses are identical for unknown email vs wrong password (anti-enumeration, constant-time dummy hash).
- Admins are never created via API; only bootstrapped from `ADMIN_EMAIL`/`ADMIN_PASSWORD` on first start.

## Gotchas
- `select: false` fields (`passwordHash`, `refreshTokens`, `lockUntil`, `failedLoginAttempts`) must be explicitly selected.
- `/api/v1/admin/customers/*` always filter `role: 'CUSTOMER'` so admins can't modify other admins.

## Operations

<!-- AUTO-GENERATED:operations START (npm run context:sync) -->

Spec: `specs/openapi/user.openapi.yaml` (v1.1.0)

| operationId | Endpoint | Access | Requirements | Rules |
|---|---|---|---|---|
| `register` | `POST /api/v1/auth/register` | public | CL-01 | BR-01 |
| `login` | `POST /api/v1/auth/login` | public | CL-02, AD-01 | BR-02, BR-03 |
| `refreshToken` | `POST /api/v1/auth/refresh` | public | CL-02, AD-01 | BR-03 |
| `logout` | `POST /api/v1/auth/logout` | any user | CL-02, AD-01 | — |
| `getMe` | `GET /api/v1/users/me` | any user | CL-02 | — |
| `updateMe` | `PATCH /api/v1/users/me` | any user | CL-01 | — |
| `listCustomers` | `GET /api/v1/admin/customers` | ADMIN | AD-03 | — |
| `getCustomer` | `GET /api/v1/admin/customers/{id}` | ADMIN | AD-03 | — |
| `updateCustomerStatus` | `PATCH /api/v1/admin/customers/{id}` | ADMIN | AD-03 | BR-03 |
| `customerReport` | `GET /api/v1/admin/reports/customers` | ADMIN | AD-09 | — |
| `getMyKyc` | `GET /api/v1/kyc` | CUSTOMER | CL-14 | BR-25 |
| `uploadKycDocument` | `POST /api/v1/kyc/documents` | CUSTOMER | CL-14 | BR-25, BR-31 |
| `getMyKycDocument` | `GET /api/v1/kyc/documents/{docId}` | CUSTOMER | CL-14 | — |
| `removeKycDocument` | `DELETE /api/v1/kyc/documents/{docId}` | CUSTOMER | CL-14 | BR-25 |
| `adminGetCustomerKyc` | `GET /api/v1/admin/customers/{id}/kyc` | ADMIN | AD-13 | BR-25 |
| `adminReviewKyc` | `POST /api/v1/admin/customers/{id}/kyc/review` | ADMIN | AD-13 | BR-25, BR-26 |
| `adminGetKycDocument` | `GET /api/v1/admin/customers/{id}/kyc/documents/{docId}` | ADMIN | AD-13 | — |
| `internalSearchCustomers` | `GET /internal/customers/search` | internal | NFR-02, AD-15 | BR-35 |
| `internalGetUser` | `GET /internal/users/{id}` | internal | NFR-02 | — |

<!-- AUTO-GENERATED:operations END -->

## KYC (CL-14, AD-13, BR-25/26)

- Automatic checks never verify KYC: passing identity + address documents set status AWAITING_APPROVAL; only an admin review (adminReviewKyc VERIFIED) makes it VERIFIED. On boot, reconcileKycStatuses() moves older automatic VERIFIED records (no admin decision) back to AWAITING_APPROVAL.
- Rules: `src/domain/kyc.js` (pure) - pattern matching (Aadhaar Verhoeff, PAN `AAAPx9999x` with P, passport, EPIC, DL, 6-digit PIN), keyword matching (issuer wording), name / DOB match with the profile, utility bills < 90 days, urban / semi-urban / rural classification of the address (`classifyArea`, a BR-29 model feature).
- I/O: `src/kyc/io.js` - private storage (Azure Blob container `KYC_DOCUMENTS_CONTAINER`, default `kyc-documents`, else `.data/kyc-documents`), PDF text via unpdf, optional AI transcription of images (never auto-verified: MANUAL_REVIEW), KYC guidelines retrieved from knowledge-service (`/internal/knowledge/retrieve`).
- Handlers: `src/kyc/handlers.js`. Numbers are stored masked; `User.toJSON` exposes only `kycStatus` and `areaType`. Claims-service reads `kycStatus` via `internalGetUser` to enforce BR-26.
