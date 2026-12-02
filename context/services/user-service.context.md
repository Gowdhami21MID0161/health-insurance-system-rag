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

Spec: `specs/openapi/user.openapi.yaml` (v1.0.0)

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
| `internalGetUser` | `GET /internal/users/{id}` | internal | NFR-02 | — |

<!-- AUTO-GENERATED:operations END -->
