# ADR-0001: Mount HTTP routes from the OpenAPI spec
**Status:** Accepted
**Context:** Hand-written routers drift from documentation; drift is the #1 source of integration bugs between frontend and services and between services.
**Decision:** Each service's routes, authentication mode, role checks and request validation are derived at boot from `specs/openapi/<svc>.openapi.yaml` (`@ims/common#mountFromSpec`). Handlers are a map keyed by `operationId`. Boot fails on any mismatch.
**Consequences:** + Docs can't be wrong; + security posture is reviewable in the spec; + harness can generate probes for every operation. − Every behaviour change needs a spec edit (intended).
