# Health Insurance Management System — SDD Architecture

> **Scope:** a PolicyBazaar-style digital **health insurance** platform for a **single insurer** (plan types: Individual, Family Floater, Senior Citizen, Critical Illness, Super Top-Up): two modules (Client, Admin), six microservices, React + Vite frontend, Node.js + Express backend, MongoDB.
> **Method:** Spec-Driven Development (SDD), with three cross-cutting layers: **Context Engineering**, **Harness Verification** and **Security**.

---

## 1. Executive Summary

The system lets customers discover health plans, get a server-calculated premium quote (age of eldest member, family size, smoker / pre-existing disease loadings, add-ons), buy and pay online, then raise and track claims. Insurer staff manage the product catalog, customers, payments, claim adjudication, notifications and reports.

The main architectural decision is that **specifications are executable**:

| Principle | How it is enforced in this codebase |
|---|---|
| Specs are the source of truth | `specs/` holds requirements (CL/AD/NFR ids), business rules (BR ids) and one OpenAPI contract per service |
| Code is derived from specs | Routes, auth mode, RBAC and request validation are **mounted from the OpenAPI file at boot** (`@ims/common#mountFromSpec`). A missing or extra handler stops the service from starting |
| Every change is verified | The **Harness** (`npm run harness`) runs 5 stages: spec lint → traceability → drift → context integrity → executable tests. A merge needs a `PASS` verdict |
| AI and humans work from the same context | The **Context Engineering Layer** (`CLAUDE.md`, glossary, per-service context packs generated from the specs, ADRs, prompt templates) keeps the context small and correct |
| Secure by default | Zero-trust JWT verification in every service, spec-declared RBAC, closed request schemas, idempotent payments, PCI data minimisation, audit trail, rate limits |

**Outcome:** 19 functional requirements and 3 NFRs are traced to 48 API operations, 15 business rules are each covered by at least one test, and about 700 automated checks gate every change.

---

## 2. System Context Diagram

```mermaid
flowchart LR
    Customer([👤 Customer<br/>web / mobile browser])
    Admin([🛡️ Insurer Admin<br/>back-office staff])

    subgraph IMS["Insurance Management System"]
        FE[React + Vite SPA<br/>Client & Admin portals]
        GW[API Gateway]
        SVCS[6 Microservices]
        DB[(MongoDB)]
    end

    PSP[[Payment Gateway / PSP<br/>Razorpay, Stripe… mock in v1]]
    EMAIL[[Email Provider<br/>SES / SendGrid]]
    SMS[[SMS Provider]]
    OBS[[Log / Monitoring stack]]

    Customer -- HTTPS --> FE
    Admin -- HTTPS --> FE
    FE -- REST/JSON + JWT --> GW
    GW --> SVCS
    SVCS --> DB
    SVCS -- charge --> PSP
    SVCS -- notify --> EMAIL
    SVCS -- notify --> SMS
    SVCS -- JSON logs + correlation id --> OBS
```

| External actor/system | Interaction |
|---|---|
| Customer | Registers, browses, quotes, buys, pays, claims, reads notifications |
| Admin | Manages catalog and customers, views payments, adjudicates claims, sends notifications, views reports |
| Payment gateway | Card / UPI / net-banking charge. Adapter in `payment-service/src/domain/gateway.js` |
| Email/SMS providers | Channel adapters in `notification-service/src/channels/` |

---

## 3. Business Architecture

### 3.1 Capability map

```mermaid
flowchart TB
    subgraph Client["Client Module (CUSTOMER)"]
        C1[CL-01 Register] --- C2[CL-02 Login]
        C3[CL-03 View Policies] --- C4[CL-04 Policy Details]
        C5[CL-05 Calculate Premium] --- C6[CL-06 Buy Policy]
        C7[CL-07 Make Payment] --- C8[CL-08 My Policies]
        C9[CL-09 Submit Claim] --- C10[CL-10 Track Claim]
        C11[CL-11 Notifications]
    end
    subgraph AdminM["Admin Module (ADMIN)"]
        A1[AD-01 Login] --- A2[AD-02 Manage Policies]
        A3[AD-03 Manage Customers] --- A4[AD-04 View Payments]
        A5[AD-05 Review Claims] --- A6[AD-06 Approve] --- A7[AD-07 Reject]
        A8[AD-08 Send Notifications] --- A9[AD-09 Reports]
    end
```

### 3.2 Capability → service ownership

| Business capability | Requirements | Owning service |
|---|---|---|
| Identity & Access | CL-01, CL-02, AD-01 | **User** |
| Customer management | AD-03 | **User** |
| Product catalog | CL-03, CL-04, AD-02 | **Policy** |
| Policy administration (purchase lifecycle) | CL-06, CL-08 | **Policy** |
| Health rating / underwriting | CL-05 | **Premium** |
| Billing & collections | CL-07, AD-04 | **Payment** |
| Claims management | CL-09, CL-10, AD-05..07 | **Claims** |
| Customer communication | CL-11, AD-08 | **Notification** |
| Management reporting | AD-09 | each service exposes `/api/v1/admin/reports/<domain>`; the admin UI composes them |

### 3.3 Core value stream: "Quote to Claim"

```mermaid
flowchart LR
    A[Browse catalog] --> B[Quote<br/>30-min validity] --> C[Purchase<br/>PENDING_PAYMENT] --> D[Pay<br/>idempotent] --> E[Policy ACTIVE<br/>policy no. issued] --> F[Claim SUBMITTED] --> G[UNDER_REVIEW] --> H{Decision}
    H -->|approve| I[APPROVED]
    H -->|reject + reason| J[REJECTED]
```

### 3.4 Domain lifecycles

| Entity | States |
|---|---|
| Policy (product) | `ACTIVE ⇄ INACTIVE → RETIRED` (soft delete only) |
| Purchase | `PENDING_PAYMENT → ACTIVE → EXPIRED / CANCELLED` |
| Payment | `INITIATED → SUCCESS / FAILED` |
| Claim | `SUBMITTED → UNDER_REVIEW → APPROVED / REJECTED`; also `SUBMITTED → REJECTED` (BR-12) |

The business rules BR-01..BR-15 are listed in `specs/requirements/business-rules.yaml`.

---

## 4. High-Level Architecture

```mermaid
flowchart TB
    subgraph Presentation["Presentation tier"]
        SPA["React 18 + Vite SPA<br/>/ (client) · /admin (admin)<br/>served by nginx"]
    end

    subgraph Edge["Edge tier"]
        GW["API Gateway :8080<br/>helmet · CORS allow-list · rate limits<br/>correlation id · routing table · strips x-internal-key"]
    end

    subgraph Services["Service tier (Node.js 20 + Express)"]
        US[User :4001]
        PS[Policy :4002]
        PR[Premium :4003]
        PA[Payment :4004]
        CL[Claims :4005]
        NO[Notification :4006]
    end

    subgraph Platform["Shared platform: @ims/common"]
        SE[Spec engine<br/>mount · validate · guard]
        SEC[JWT · internal key · sanitize]
        OBS[pino logger · audit · correlation ctx]
        HTTP[Service client · notify]
    end

    subgraph Data["Data tier: MongoDB 7 (database per service)"]
        D1[(ims_users)]
        D2[(ims_policies)]
        D3[(ims_premiums)]
        D4[(ims_payments)]
        D5[(ims_claims)]
        D6[(ims_notifications)]
    end

    SPA -->|/api/v1/*| GW
    GW --> US & PS & PR & PA & CL & NO
    US --- D1
    PS --- D2
    PR --- D3
    PA --- D4
    CL --- D5
    NO --- D6
    Services -.uses.- Platform
```

**Technology choices**

| Concern | Choice | Reason |
|---|---|---|
| Frontend | React 18, Vite 5, React Router 6 | Required stack. Fast dev server, code-split SPA |
| Backend | Node.js 20, Express 4 | Required stack. Mature middleware ecosystem |
| Contract | OpenAPI 3.0.3 + Ajv | Executable specs (routing, validation, RBAC) |
| Data | MongoDB 7 + Mongoose 8 | Required stack. Flexible policy/claim documents, aggregation for reports |
| Auth | JWT (HS256, 15 min) + rotating refresh tokens | Stateless verification in each service (ADR-0004) |
| Logging | pino JSON with redaction and correlation id | Structured, fast, PII-safe |
| Packaging | npm workspaces monorepo, Docker Compose | One version of the shared platform; one image recipe |

---

## 5. Microservices Architecture

```mermaid
flowchart LR
    GW{{API Gateway}}

    subgraph User["User Service"]
        U1[auth · profile · customers]
    end
    subgraph Policy["Policy Service"]
        P1[catalog · purchases]
    end
    subgraph Premium["Premium Service"]
        R1[rating engine · quotes]
    end
    subgraph Payment["Payment Service"]
        Y1[payments · PSP adapter]
    end
    subgraph Claims["Claims Service"]
        K1[claims · state machine]
    end
    subgraph Notif["Notification Service"]
        N1[inbox · email · sms]
    end

    GW --> User & Policy & Premium & Payment & Claims & Notif

    Premium -- "internalGetPolicy" --> Policy
    Policy -- "internalGetQuote" --> Premium
    Payment -- "internalGetPurchase<br/>internalActivatePurchase" --> Policy
    Claims -- "internalGetPurchase" --> Policy
    Notif -- "internalGetUser" --> User
    User & Policy & Payment & Claims -. "notify() → internalCreateNotification" .-> Notif
```

**Service anatomy** (identical in every service):

```
services/<name>/src/
├── app.js        buildApp(): createServiceApp({ specName, handlers })   ← no I/O, harness-testable
├── index.js      connect Mongo, seed, listen, graceful shutdown
├── handlers.js   { [operationId]: async (req, res) => … }  orchestration only
├── domain/       pure business rules (BR-xx); no I/O
└── models/       Mongoose schemas (one DB per service)
```

**Integration patterns**

| Pattern | Where |
|---|---|
| API gateway / edge routing | `gateway/src/routes.js`. `/internal/*` is never routed (NFR-02, harness-verified) |
| Synchronous REST + internal key | `@ims/common#serviceClient`: 5s timeout, correlation-id propagation, upstream error mapping |
| Best-effort notifications | `@ims/common#notify`: failures are logged and never roll back business work (ADR-0003) |
| Idempotency | `Idempotency-Key` on payments + unique indexes; idempotent purchase activation |
| Optimistic concurrency | Claims (`optimisticConcurrency`) stop two admins deciding the same claim |
| Reconciliation flag | Payment captured but activation failed → `reconciliationRequired=true` |
| Database per service | ADR-0002 |

---

## 6. Service Responsibilities

| Service | Responsibilities | Owns (collections) | Public API (via gateway) | Internal API |
|---|---|---|---|---|
| **User** :4001 | Registration, login, lockout, token issue/refresh/rotation/revocation, profile, customer admin (list/search/block), customer report, admin bootstrap | `users` | `/api/v1/auth/*`, `/api/v1/users/me`, `/api/v1/admin/customers*`, `/api/v1/admin/reports/customers` | `GET /internal/users/{id}` |
| **Policy** :4002 | Product catalog CRUD (retire = soft delete), active catalog browsing, purchase creation from a quote, purchase lifecycle, activation and policy-number issue, sales report | `policies`, `purchases` | `/api/v1/policies*`, `/api/v1/purchases*`, `/api/v1/admin/policies*`, `/api/v1/admin/purchases`, `/api/v1/admin/reports/policies` | `GET /internal/policies/{id}`, `GET /internal/purchases/{id}`, `POST /internal/purchases/{id}/activate` |
| **Premium** :4003 | Health rating engine (base × age factor of eldest member + family-floater member loading + smoker/PED loadings + add-ons − term discount + 18% GST), eligibility checks, quotes with 30-min TTL | `quotes` | `POST /api/v1/premiums/quote`, `GET /api/v1/premiums/quotes/{id}` | `GET /internal/quotes/{id}` |
| **Payment** :4004 | Payment orchestration, method validation (Luhn, expiry), PSP adapter, idempotency, PCI minimisation, activation trigger, reconciliation flag, revenue report | `payments` | `/api/v1/payments*`, `/api/v1/admin/payments`, `/api/v1/admin/reports/payments` | — |
| **Claims** :4005 | Health claim intake (hospitalisation, day-care, maternity, critical illness, OPD, ambulance…) with eligibility and limits, claim numbering, review/approve/reject state machine, timeline audit, claim report | `claims`, `counters` | `/api/v1/claims*`, `/api/v1/admin/claims*`, `/api/v1/admin/reports/claims` | — |
| **Notification** :4006 | Inbox (per-user + broadcast), read state, admin send, EMAIL/SMS channel adapters, delivery tracking | `notifications` | `/api/v1/notifications*`, `/api/v1/admin/notifications` | `POST /internal/notifications` |
| **API Gateway** :8080 | TLS termination point (behind LB), CORS, rate limiting (global + auth brute-force), security headers, correlation id, routing, health aggregation | — | `/api/*`, `/health`, `/health/services` | — |

The full per-operation tables are generated into `context/services/*.context.md`.

---

## 7. Data Flow

### 7.1 Quote → Buy → Pay → Activate (CL-05 … CL-08)

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer (SPA)
    participant G as Gateway
    participant PR as Premium
    participant P as Policy
    participant PA as Payment
    participant PSP as Payment Gateway
    participant N as Notification

    C->>G: POST /premiums/quote {policyId, age, SI, term, addOns} + JWT
    G->>PR: forward (+x-correlation-id)
    PR->>P: GET /internal/policies/{id}
    P-->>PR: rating params
    PR->>PR: assertEligible (BR-06) · calculatePremium (BR-05)
    PR-->>C: 201 Quote {breakdown, totalPremium, expiresAt +30m}

    C->>G: POST /purchases {quoteId, nominee}
    G->>P: forward
    P->>PR: GET /internal/quotes/{id}
    P->>P: owner + unexpired + ACTIVE (BR-07, BR-04)
    P-->>C: 201 Purchase PENDING_PAYMENT (totalPremium from quote)

    C->>G: POST /payments {purchaseId, method, card} + Idempotency-Key
    G->>PA: forward
    PA->>PA: replay? same key → return original (BR-08)
    PA->>P: GET /internal/purchases/{id}
    PA->>PA: owner + PENDING_PAYMENT, amount = totalPremium (BR-08)
    PA->>PA: persist brand+last4 only (BR-15)
    PA->>PSP: charge(amount, card)
    PSP-->>PA: ok / declined
    alt success
        PA->>P: POST /internal/purchases/{id}/activate {paymentId}
        P->>P: atomic PENDING_PAYMENT→ACTIVE, policyNumber, dates (BR-09)
        P--)N: POLICY_ISSUED
        PA--)N: PAYMENT_SUCCESS
    else declined
        PA--)N: PAYMENT_FAILED
    end
    PA-->>C: 201 Payment {status}
```

### 7.2 Claim submission and adjudication (CL-09, CL-10, AD-05..07)

```mermaid
sequenceDiagram
    autonumber
    actor C as Customer
    actor A as Admin
    participant K as Claims
    participant P as Policy
    participant N as Notification

    C->>K: POST /claims {purchaseId, incidentDate, amount, docs}
    K->>P: GET /internal/purchases/{id}
    K->>K: own + ACTIVE + in coverage (BR-10), amount ≤ SI − approved (BR-11)
    K->>K: claimNumber CLM-YYYY-nnnnnn, timeline[SUBMITTED]
    K--)N: CLAIM_SUBMITTED
    K-->>C: 201 Claim

    A->>K: POST /admin/claims/{id}/review
    K->>K: transition SUBMITTED→UNDER_REVIEW (BR-12) + timeline (BR-14)
    K--)N: CLAIM_UNDER_REVIEW
    A->>K: POST /admin/claims/{id}/approve {approvedAmount}
    K->>K: 0 < approved ≤ claimed (BR-13), optimistic lock
    K--)N: CLAIM_APPROVED
    C->>K: GET /claims/{id}  (track: status + timeline)
```

**AI orchestration (ADR-0006).** The claim agent's assessment runs as a **LangGraph** `StateGraph` (`claims-service/src/ai/claimGraph.js`):
`rules` (deterministic BR-24..28, the only node that decides) → `policy_evidence` (RAG) → `explain` (LangChain `AzureChatOpenAI`, JSON) → `validate` (BR-31),
or → `rule_summary` when no model is configured or it fails. The assistant's RAG runs as a **LangChain** `RunnableSequence`
(`knowledge-service/src/retrieval/ragChain.js`): `PolicyRetriever` → evidence gate → prompt → chat model → citation grounding → BR-31 validation.
Responses carry the trace (`aiAssessment.workflow`, `pipeline`).

### 7.3 Authentication flow

```mermaid
sequenceDiagram
    actor U as User
    participant G as Gateway
    participant US as User Service
    participant X as Any Service
    U->>G: POST /auth/login (rate-limited 20 / 15 min / IP)
    G->>US: forward
    US->>US: lockout/blocked check (BR-02/03) · bcrypt compare · constant-time on unknown email
    US-->>U: accessToken (JWT 15m) + refreshToken (opaque, hashed at rest)
    U->>G: GET /api/v1/... Authorization: Bearer JWT
    G->>X: forward (x-internal-key stripped)
    X->>X: verify signature, alg, iss, aud, exp · x-roles from spec
    U->>US: POST /auth/refresh → rotation (old token invalidated)
```

### 7.4 Data ownership and classification

| Data | Store | Classification | Protection |
|---|---|---|---|
| Credentials | ims_users.users.passwordHash | Secret | bcrypt (cost 12), `select:false`, never logged |
| Refresh tokens | ims_users.users.refreshTokens | Secret | SHA-256 hash only, rotation, max 5 |
| PII (name, email, phone, DOB, address) | ims_users | Confidential | Owner-scoped APIs, masked in notification logs |
| Card data | **not stored** | PCI | Only brand + last4. Schema `strict:'throw'` |
| Policy, purchase, claim, payment records | per-service DB | Confidential | Owner-scoped queries, admin RBAC, audit logs |

---

## 8. Security Architecture

```mermaid
flowchart TB
    subgraph L1["L1 Edge (gateway)"]
        e1[TLS at LB / ingress]
        e2[helmet headers + strict CSP]
        e3[CORS allow-list]
        e4[Rate limit: global 300/min, auth 20/15min]
        e5[Strip x-internal-key · never route /internal]
    end
    subgraph L2["L2 Identity"]
        i1[bcrypt-12 · password policy BR-01]
        i2[Lockout BR-02 · block BR-03]
        i3[JWT HS256 pinned alg, iss, aud, 15m]
        i4[Refresh rotation + revocation]
    end
    subgraph L3["L3 Service (zero trust, from spec)"]
        s1[Every service verifies JWT itself]
        s2[RBAC from x-roles]
        s3[internalKey for /internal, timing-safe compare]
        s4[Ajv validation, closed schemas, no mass assignment]
        s5[NoSQL operator stripping]
        s6[Ownership scoping userId = req.user.id]
    end
    subgraph L4["L4 Data"]
        d1[DB per service]
        d2[PCI minimisation BR-15]
        d3[Hash secrets at rest]
        d4[Unique / partial indexes for integrity]
    end
    subgraph L5["L5 Observability & audit"]
        o1[Correlation id end-to-end]
        o2[AUDIT events: login, status change, payment, claim decision]
        o3[Log redaction of secrets/PII]
    end
    L1 --> L2 --> L3 --> L4 --> L5
```

### 8.1 Threat model (STRIDE summary)

| Threat | Example | Control(s) | Verified by |
|---|---|---|---|
| **S**poofing | Forged JWT; client sends `x-internal-key` | Signature + alg pinning + iss/aud; gateway strips the header; timing-safe key compare | harness `security.contract` (forged token → 401; internal ops reject user tokens) |
| **T**ampering | Client sends `amount` or `role: ADMIN` | Closed schemas (`additionalProperties:false`); server-side premium | harness mass-assignment probe on every body-accepting op; spec-lint rule |
| **R**epudiation | Admin denies rejecting a claim | Claim timeline (actor, role, time) + AUDIT logs | BR-14 test |
| **I**nformation disclosure | User enumeration; card data leak; IDOR | Identical login errors with constant-time dummy hash; no PAN/CVV; owner-scoped queries | BR-15 schema test |
| **D**enial of service | Credential stuffing; large payloads | Rate limits; 100kb body limit; pagination max 100 | gateway config |
| **E**levation of privilege | Customer calls admin API | `x-roles` RBAC derived from the spec | harness generates a 403 probe for every role-restricted op |
| Injection | `{"email": {"$gt": ""}}` | Ajv types + `$`/`.` key stripping + regex escaping for search | harness NoSQL injection test |
| Double charge | Retry after a timeout | Idempotency-Key + unique indexes + atomic activation | BR-08 test |

### 8.2 Production hardening checklist
- Secrets from a vault (not `.env`); rotate `JWT_SECRET` and `INTERNAL_API_KEY`. Move to RS256 + JWKS (ADR-0004).
- Replace the shared internal key with mTLS (service mesh) for service-to-service identity.
- Refresh token in an httpOnly, Secure, SameSite=Strict cookie instead of sessionStorage.
- MongoDB auth + TLS, least-privilege user per database, encryption at rest, backups.
- Ship AUDIT logs to an immutable store (WORM). Alert on lockout spikes and `reconciliationRequired`.
- Real PSP via hosted fields/tokenisation, so card data never touches our servers (PCI SAQ-A).
- Object storage + malware scanning for claim documents (v1 stores HTTPS links only).

---

## 9. SDD Architecture Flowchart

```mermaid
flowchart TD
    CR([Change request / new feature]) --> S1

    subgraph SPEC["① SPECIFY: specs/"]
        S1[Requirement CL/AD/NFR-xx<br/>with acceptance criteria] --> S2[Business rules BR-xx]
        S2 --> S3[OpenAPI contract<br/>operationId · x-requirements · x-roles · x-business-rules · closed schemas]
    end

    S3 --> CTX

    subgraph CONTEXT["② CONTEXT ENGINEERING: context/ + CLAUDE.md"]
        CTX[npm run context:sync<br/>regenerate operation tables from spec]
        CTX --> CP[Load minimal context:<br/>CLAUDE.md → glossary → service pack → spec → listed BRs]
        CP --> PT[Prompt templates<br/>01-specify · 02-implement · 03-verify]
    end

    PT --> IMPL

    subgraph BUILD["③ IMPLEMENT: services/"]
        IMPL[domain/ pure BR functions] --> H[handlers keyed by operationId]
        H --> MOUNT[mountFromSpec at boot:<br/>routes + guard + Ajv validation]
        IMPL --> T[harness test named with each BR id]
    end

    MOUNT --> HV

    subgraph HARNESS["④ HARNESS VERIFICATION: harness/"]
        HV[1 spec-lint] --> TR[2 traceability<br/>req→op · BR→op · BR→test]
        TR --> DR[3 spec-drift<br/>handlers == ops · gateway routing]
        DR --> CI[4 context-integrity<br/>packs complete & fresh]
        CI --> EX[5 executable tests<br/>BR unit tests + generated 401/403/400 probes]
    end

    EX --> V{Verdict}
    V -- FAIL --> FB[Report lists exact gaps<br/>harness-report.md] --> IMPL
    V -- PASS --> REV[③b Independent review<br/>prompt 03-verify] --> MERGE([Merge → CI → Docker deploy])

    subgraph SECURITY["⑤ SECURITY LAYER: cross-cutting"]
        SC[Spec: security + x-roles + closed schemas]
        SR[Runtime: guard · sanitize · helmet · rate limit · audit]
        SV[Harness: auth/RBAC/injection probes per operation]
    end
    S3 -.-> SC
    MOUNT -.-> SR
    EX -.-> SV
```

---

## 10. Context Engineering Layer

Context engineering means giving an AI agent or a new engineer exactly the context they need: complete, small and correct.

| Artifact | Purpose |
|---|---|
| `CLAUDE.md` | Golden rules, load order, commands, repo map. The entry point for any agent |
| `context/glossary.md` | Ubiquitous language, so prompts, code and specs use the same terms |
| `context/context-manifest.json` | Machine-readable map: for each service, its context pack, spec and source files |
| `context/services/*.context.md` | Hand-written invariants and gotchas, plus an **auto-generated operation table** (`npm run context:sync`) |
| `context/adr/*` | Architecture decisions, with the reasoning behind each constraint |
| `context/prompts/*` | Templates for the SDD loop: specify → implement → verify |
| Runtime context (`@ims/common/context.js`) | AsyncLocalStorage carries correlation id + user identity into logs and downstream calls (NFR-03) |

The **context-integrity** harness stage fails if a manifest file is missing, a service has no pack, or a pack is missing any operation in its spec. Stale context is treated as a defect.

---

## 11. Harness Verification Layer

| Stage | What it proves | Example failure it catches |
|---|---|---|
| 1. spec-lint | OpenAPI is valid; house rules (operationId, x-requirements, closed request schemas, `/internal` uses internalKey, admin paths need ADMIN) | An admin endpoint added without `x-roles` |
| 2. traceability | Every requirement has an operation; every BR is attached to an operation **and** tested; no dangling ids | BR-11 implemented but no test references it |
| 3. spec-drift | `handlers` keys == spec operationIds; gateway routes every public path to the right service and no internal path | Handler renamed, or a new service path not routed |
| 4. context-integrity | Context layer complete and in sync with specs | Spec gains `cancelPurchase` but the context pack wasn't synced |
| 5. tests | Pure BR tests + **probes generated from the spec** for every operation: 401 without/forged token, 403 for wrong role, 401 on internal ops, 400 on undeclared fields, 404 on undocumented routes, security headers, correlation id | A handler that forgot RBAC, or a schema that allows extra fields |

Output: `harness/reports/harness-report.{json,md}`, including the requirement → operation traceability matrix. CI (`.github/workflows/harness.yml`) runs it on every PR.

---

## 12. Deployment View

```mermaid
flowchart LR
    subgraph Docker Compose / Kubernetes
        FE[frontend nginx :3000] -->|/api proxy| GW[gateway :8080]
        GW --> US[user] & PS[policy] & PR[premium] & PA[payment] & CL[claims] & NO[notification]
        US & PS & PR & PA & CL & NO --> M[(mongo:7)]
    end
```

* One Dockerfile per microservice (`services/<name>/Dockerfile`, `gateway/Dockerfile`, `frontend/Dockerfile`): two-stage builds that install only that service's production dependencies, run as a non-root user and have a health check.
* Liveness: `/health`. Readiness: `/ready` (Mongo connected). Gateway aggregation: `/health/services`.
* Stateless services scale horizontally. Rate-limit state should move to Redis when the gateway has more than one replica.

## 13. Roadmap

| Next step | Why |
|---|---|
| Transactional outbox + broker (Kafka/RabbitMQ) | Guaranteed event delivery, decoupled notifications and reporting |
| Reporting service fed by events | Cross-domain analytics without cross-database reads |
| RS256/JWKS + mTLS mesh | Stronger service identity, key rotation |
| Contract tests against a live stack (Testcontainers) | Response-schema verification in the harness |
| Policy renewal & expiry scheduler | Move `ACTIVE → EXPIRED` and send renewal reminders |

---

## 14. Insurance Knowledge Assistant (RAG)

A seventh microservice, **knowledge-service** (port 4007), adds a grounded insurance assistant. Full design: [RAG_INTEGRATION.md](RAG_INTEGRATION.md).

```mermaid
flowchart LR
    AD[Admin: upload PDF] --> GW{{Gateway}} --> KS[knowledge-service]
    KS --> BLOB[(Azure Blob<br/>insurance-documents)]
    KS --> MD[(MongoDB<br/>metadata)]
    KS -- ingest: extract · clean · chunk 1000/200 · embed --> AOAI[Azure OpenAI<br/>text-embedding-3-small]
    KS --> SRCH[(Azure AI Search<br/>vector + keyword index)]
    CU[Customer: question] --> GW
    KS -- user context --> US[user-service] & PS[policy-service]
    KS -- top 10 → rerank → top 5 --> SRCH
    KS -- grounded prompt --> GPT[Azure OpenAI gpt-4o]
    KS -- answer + citations --> CU
```

| Rule | Guarantee |
|---|---|
| BR-16 | Answers only from retrieved passages; otherwise "I could not find this information in the available policy documents." |
| BR-17 | Every answer cites document name and page |
| BR-18 | PDF only, ≤20 MB, unique |
| BR-19 | 1000-character chunks, 200 overlap, page + section kept |
| BR-20 | Customer priority: own active policy → own policies → claims guide → general docs |
| BR-21 | Delete removes vectors, blob and metadata |

