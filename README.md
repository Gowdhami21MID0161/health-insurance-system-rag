# SecureLife Health — Health Insurance Management System (Spec-Driven)

A PolicyBazaar-style **health insurance** platform for a **single insurer**, built with **Spec-Driven Development**.

Health plans offered: **Individual · Family Floater (up to 6 members) · Senior Citizen · Critical Illness · Super Top-Up**.

* **Client module:** register · login · browse policies · policy details · premium calculator · buy · pay · my policies · submit and track claims · notifications
* **Admin module:** login · manage policies · manage customers · view payments · review/approve/reject claims · send notifications · reports dashboard
* **Stack:** React 18 + Vite · Node.js 20 + Express · MongoDB 7 · 6 microservices + API gateway

📐 Full architecture (executive summary, context, business, HLA, microservices, data flows, security, SDD flowchart): **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**
🤖 Insurance Assistant (RAG: Azure Blob + Azure OpenAI + Azure AI Search): **[docs/RAG_INTEGRATION.md](docs/RAG_INTEGRATION.md)** · Azure setup: **[docs/AZURE_SETUP.md](docs/AZURE_SETUP.md)**

## How SDD works here (in 30 seconds)

```
specs/  ──▶  @ims/common mounts routes, auth, RBAC and validation FROM the OpenAPI files
  │                     │
  │                     ▼
  └──────▶  harness/ proves code == spec  (lint · traceability · drift · context · tests)
context/ + CLAUDE.md  give humans and AI agents the minimal, correct context to change it
```

Add an operation to a spec without implementing it and the service **refuses to boot** and the harness **fails**, listing what's missing.

## Quick start: no Docker needed (Windows, macOS, Linux)

You need **Node.js 20+** (https://nodejs.org). Then, in the project folder:

```bash
npm install
npm start
```

`npm start` installs anything missing, starts MongoDB, runs all 6 services and the gateway, waits until they're healthy, then starts the website:

| URL | What |
|---|---|
| http://localhost:5173 | Customer home and the admin sign-in form |
| http://localhost:8080/health/services | Service health |

admin@ims.local / Admin@12345


**MongoDB:** if one is already running on `localhost:27017`, it is used. Otherwise a private MongoDB is downloaded once (a few hundred MB) and its data is kept in `.data/mongo`. To use MongoDB Atlas instead, create a `.env` file with
`MONGO_BASE_URL=mongodb+srv://<user>:<password>@<cluster>.mongodb.net/?retryWrites=true&w=majority`.

Press **Ctrl+C** to stop everything.

## Insurance Assistant (RAG)

With the system running (`npm start`), load the 8 policy PDFs from `docs/knowledge-base/` in a second window:

```bash
npm run knowledge:load
```

* **Customers:** **Ask Assistant** in the top menu. Answers come only from the documents, with citations (document + page), and prioritise the customer's own policies.
* **Admins:** **Knowledge Base** in the sidebar. Upload, view, re-index and delete PDFs; search all documents; ask across all plans.
* Without API keys it runs in **local mode** (offline, quoted answers). Set `OPENAI_API_KEY` in `.env` for generated answers using local search, or configure the full Azure stack. See [docs/AZURE_SETUP.md](docs/AZURE_SETUP.md).

## Alternative: Docker (one container per microservice)

Every microservice has its own Dockerfile: `services/<name>/Dockerfile`, `gateway/Dockerfile` and `frontend/Dockerfile`.
Backend images are two-stage builds that install only that service's production dependencies, run as a non-root user and report health on `/health`. They are built from the repository root because every service also needs `packages/common` and `specs/`.

```bash
cp .env.example .env                 # then change the secrets (never baked into images)
docker compose build                 # builds ims/ims-<service>:1.0.0 for all 9 images
docker compose up -d                 # starts mongo + 7 services + gateway + frontend
docker compose ps                    # every container should show (healthy)
API_URL=http://localhost:8080 npm run knowledge:load   # first run only: index the policy PDFs
```

**Push the images to Docker Hub** (hub.docker.com), so any machine can pull and run them:

```bash
docker login                                   # sign in with your Docker Hub account
DOCKERHUB_USER=<your-docker-hub-username> docker compose build
DOCKERHUB_USER=<your-docker-hub-username> docker compose push   # uploads all 9 images
# on another machine: DOCKERHUB_USER=<name> docker compose pull && docker compose up -d
```

* Customer site: http://localhost:3000 · staff console: http://localhost:3000/admin · API: http://localhost:8080
* Port 8080 or 3000 taken? `GATEWAY_PORT=8081 FRONTEND_PORT=3001 docker compose up -d`
* No Azure Storage? Keep uploaded files on Docker volumes instead:
  `docker compose -f docker-compose.yml -f docker-compose.local-storage.yml up -d`
* Build or run one service on its own:
  `docker build -f services/claims-service/Dockerfile -t ims/claims-service:1.0.0 .`
* Logs: `docker compose logs -f claims-service` · stop: `docker compose down` (data volumes are kept)

## Verification (Harness)

```bash
npm run harness          # full gate, writes harness/reports/harness-report.md
npm run harness:spec     # fast: spec-lint + traceability + drift
npm run context:sync     # regenerate context packs after editing a spec
```

## Try the happy path
1. Register → open **Family Health Floater** → choose members, age of eldest member, cover and add-ons → **Get my premium**.
2. Enter a nominee → **Buy** → pay with card `4111 1111 1111 1111` (any future expiry, any CVV). Card `4000 0000 0000 0002` is declined.
3. **My Policies** shows the policy number → **File a claim**.
4. As admin: **Claims → Start review → Approve**. The customer sees the timeline and gets a notification.

## Repository layout
```
specs/                 requirements.yaml (CL/AD/NFR) · business-rules.yaml (BR) · openapi/*.yaml
context/               glossary · context-manifest.json · services/*.context.md · adr/ · prompts/
harness/               run.mjs · checks/ (static stages) · tests/ (BR + generated security probes)
packages/common/       spec engine · JWT/RBAC guard · validation · logger/audit · errors · service client
services/<name>/src/   app.js · index.js · handlers.js · domain/ (pure rules) · models/
gateway/               edge: helmet, CORS, rate limits, routing, header stripping
frontend/              React + Vite SPA (client + /admin), nginx config, Dockerfile
docker-compose.yml     mongo + 7 services + gateway + frontend (one container each)
```

## Service ports
| Service | Port | DB |
|---|---|---|
| API Gateway | 8080 | — |
| User | 4001 | ims_users |
| Policy | 4002 | ims_policies |
| Premium | 4003 | ims_premiums |
| Payment | 4004 | ims_payments |
| Claims | 4005 | ims_claims |
| Notification | 4006 | ims_notifications |
| Knowledge (RAG) | 4007 | ims_knowledge (metadata) + Azure Blob + Azure AI Search |
