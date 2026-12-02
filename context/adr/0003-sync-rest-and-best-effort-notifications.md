# ADR-0003: Synchronous REST between services; best-effort notifications
**Status:** Accepted (v1) — revisit at scale
**Decision:** Service calls use REST with 5s timeouts, correlation-id propagation and the internal key. Notifications are fire-and-forget and never roll back business transactions. Payment→activation failure is flagged `reconciliationRequired`.
**Upgrade path:** Transactional outbox per service + broker (RabbitMQ/Kafka) for `PolicyActivated`, `PaymentSucceeded`, `ClaimStatusChanged` events; notification-service becomes a consumer.
