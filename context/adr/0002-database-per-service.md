# ADR-0002: Database per service on a shared MongoDB cluster
**Status:** Accepted
**Decision:** Each service owns a logical database (`ims_users`, `ims_policies`, ...). No service reads another's database; data crosses boundaries only through `/internal/*` APIs.
**Consequences:** + independent schema evolution and future physical split; − reports are composed per service (admin dashboard aggregates in the UI / a future reporting service fed by events).
