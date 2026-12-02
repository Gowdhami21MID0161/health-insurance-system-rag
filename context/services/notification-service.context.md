# Context Pack — notification-service

**Purpose:** In-app inbox + channel dispatch (EMAIL/SMS console adapters in `channels/`).
**Database:** `ims_notifications` · collection `notifications`
**Depends on:** user-service (`internalGetUser` for contact details)
**Depended on by:** every domain service via `@ims/common#notify` → `internalCreateNotification`

## Invariants
- Visibility (`domain/inbox.js`): a user sees notifications addressed to them; customers also see `ALL_CUSTOMERS` broadcasts.
- Read state is per user (`readBy`), so a broadcast is one document regardless of audience size.
- Dispatch is best-effort: callers never fail a business transaction because a notification failed.
- Contact details are masked in logs.

## Operations

<!-- AUTO-GENERATED:operations START (npm run context:sync) -->

Spec: `specs/openapi/notification.openapi.yaml` (v1.0.0)

| operationId | Endpoint | Access | Requirements | Rules |
|---|---|---|---|---|
| `listMyNotifications` | `GET /api/v1/notifications` | any user | CL-11 | — |
| `markNotificationRead` | `PATCH /api/v1/notifications/{id}/read` | any user | CL-11 | — |
| `markAllNotificationsRead` | `POST /api/v1/notifications/read-all` | any user | CL-11 | — |
| `adminListNotifications` | `GET /api/v1/admin/notifications` | ADMIN | AD-08 | — |
| `adminSendNotification` | `POST /api/v1/admin/notifications` | ADMIN | AD-08 | — |
| `internalCreateNotification` | `POST /internal/notifications` | internal | NFR-02, CL-11 | BR-14 |

<!-- AUTO-GENERATED:operations END -->
