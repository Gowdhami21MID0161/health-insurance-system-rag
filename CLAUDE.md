# Agent Instructions — Insurance Management System (SDD)

You are working in a **Spec-Driven Development** codebase. Specs are the source of truth;
code is a derivation of specs. Read this file, then the context pack for the service you touch.

## Golden rules
1. **Spec first.** Any change to behaviour starts in `specs/` (OpenAPI, requirements, business rules).
   Never add a route, field or status without changing the spec in the same PR.
2. **Routes are mounted from the spec.** `@ims/common#mountFromSpec` maps `operationId -> handlers[operationId]`.
   A missing or extra handler is *spec drift* and the service will refuse to boot.
3. **Auth comes from the spec.** `security` + `x-roles` drive authentication/authorization. Do not hand-roll auth checks in handlers
   (ownership checks like `userId: req.user.id` in queries are still required).
4. **Business rules live in `src/domain/` as pure functions** and are referenced by id (`BR-xx`).
   Handlers orchestrate I/O only. Throw `RuleViolation('BR-xx', msg)` for rule failures.
5. **Money is never trusted from the client.** Premiums come from premium-service only (BR-05/BR-08).
6. **Never persist or log** passwords, tokens, full card numbers or CVV (BR-15). The logger redacts known keys — don't defeat it.
7. **Verify before you finish:** `npm run harness` must print `Harness verdict: PASS`.

## Load order for context (keep the window small)
1. `CLAUDE.md` (this file)
2. `context/glossary.md` — domain language
3. `context/services/<service>.context.md` — the service you're changing
4. The OpenAPI spec named in that pack, and only the BR ids it lists
5. ADRs in `context/adr/` only if you are changing architecture

## Commands
| Task | Command |
|---|---|
| Full verification gate | `npm run harness` |
| Spec-only checks (fast) | `npm run harness:spec` |
| Refresh generated context packs after a spec change | `npm run context:sync` |
| Run a service locally | `npm run dev:<user|policy|premium|payment|claims|notification|gateway>` |
| Everything in Docker | `docker compose up --build` |
| Regenerate / load knowledge PDFs | `npm run knowledge:generate` / `npm run knowledge:load` |

## Repository map
```
specs/         source of truth (requirements, business rules, OpenAPI)
context/       context engineering layer (glossary, packs, ADRs, prompt templates)
harness/       verification layer (spec lint, traceability, drift, context, tests)
packages/common  shared platform: spec engine, security, logging, errors, clients
services/*     7 microservices (domain/ models/ handlers.js app.js index.js); knowledge-service = RAG assistant
gateway/       API gateway (edge security + routing)
frontend/      React + Vite (client + admin portals)
```
