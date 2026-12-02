# RAG Integration — SecureLife Health Insurance Knowledge Assistant

This document covers Phase 1 (codebase analysis), Phase 2 (RAG design) and Phase 3 (project modifications).
The integration adds **one microservice (`knowledge-service`)** that follows the existing conventions exactly. No existing business behaviour changes.

---

## PHASE 1 — Codebase analysis

### 1.1 Folder structure (before RAG)

```
insurance-management-system/
├── CLAUDE.md                      agent rules (context layer entry point)
├── specs/                         SOURCE OF TRUTH
│   ├── requirements/requirements.yaml    CL-01..11, AD-01..09, NFR-01..03
│   ├── requirements/business-rules.yaml  BR-01..15
│   └── openapi/<svc>.openapi.yaml        user, policy, premium, payment, claims, notification
├── context/                       glossary, context-manifest.json, services/*.context.md, adr/, prompts/
├── harness/                       run.mjs + checks/ (spec-lint, traceability, spec-drift, context) + tests/
├── packages/common/src/           shared platform: spec engine, JWT guard, errors, logger, http client, db
├── services/<name>-service/src/   app.js · index.js · handlers.js · domain/ · models/
├── gateway/src/                   routes.js (prefix → service) + app.js (helmet, CORS, rate limit, proxy)
├── frontend/src/                  React + Vite: api.js, auth.jsx, components.jsx, pages/client/*, pages/admin/*
├── scripts/start-all.mjs          one-command local launcher (no Docker)
└── docker-compose.yml, Dockerfile.service
```

### 1.2 Existing services

| Service | Port | DB | Ops | Responsibility |
|---|---|---|---|---|
| API Gateway | 8080 | — | — | Edge: CORS, rate limits, routing by path prefix, strips `x-internal-key` |
| user-service | 4001 | ims_users | 11 | Register/login (JWT), lockout, customers admin |
| policy-service | 4002 | ims_policies | 14 | Health plan catalog + purchases (policy lifecycle) |
| premium-service | 4003 | ims_premiums | 3 | Health rating engine, quotes |
| payment-service | 4004 | ims_payments | 5 | Payments, idempotency, activation trigger |
| claims-service | 4005 | ims_claims | 9 | Claim intake + review/approve/reject state machine |
| notification-service | 4006 | ims_notifications | 6 | Inbox + email/SMS adapters |

### 1.3 Existing data models (MongoDB)

| Model | Key fields |
|---|---|
| `User` | name, email (unique), phone, dateOfBirth, passwordHash, role `CUSTOMER\|ADMIN`, status, refreshTokens, lockout fields |
| `Policy` (health plan) | code, name, category `INDIVIDUAL\|FAMILY_FLOATER\|SENIOR_CITIZEN\|CRITICAL_ILLNESS\|TOP_UP`, features, exclusions, ratePerThousand, SI range, terms, ages, addOns, status |
| `Purchase` | userId, policyId, policyName, category, policyNumber, sumInsured, termYears, totalPremium, status, startDate, endDate |
| `Quote` | policyId, userId, input, breakdown, totalPremium, expiresAt (TTL) |
| `Payment` | userId, purchaseId, idempotencyKey, amount, method, cardBrand/last4, status |
| `Claim` | claimNumber, userId, purchaseId, policyNumber, claimType, amount, status, timeline |
| `Notification` | audience, userId, type, title, message, channels, readBy |

### 1.4 Existing APIs (48 operations)
Generated tables per service live in `context/services/*.context.md`. Conventions:
- Public: `/api/v1/...`. Admin: `/api/v1/admin/...` (`x-roles: [ADMIN]`). Service-to-service: `/internal/...` (`x-internal-key`).
- Routes are **mounted from the OpenAPI spec** (`mountFromSpec`). The handler map is keyed by `operationId`.

### 1.5 Authentication
- user-service issues **HS256 JWT** (15 min) with `sub`, `role`, `email`, `name`. Refresh tokens rotate.
- Every service verifies the JWT itself (`@ims/common/spec.js#guard`). RBAC comes from the spec's `x-roles`.
- Frontend stores the session in `sessionStorage`. `api.js` adds `Authorization: Bearer` and refreshes once on a 401.

### 1.6 Admin portal
`AdminLayout` sidebar plus pages: Dashboard, Health Plans, Customers, Payments, Claims, Notifications. Guarded by `<RequireRole role="ADMIN">`.

### 1.7 Policy service
Catalog (`Policy`) and customer holdings (`Purchase`). There was no internal endpoint to list a user's purchases, which the RAG user-context builder needs, so one **additive** internal endpoint is required.

### 1.8 Claims service
Claim intake with BR-10/11 eligibility and the BR-12..14 state machine. Claims guidance (documents, timelines) is not stored anywhere today. That is exactly what `ClaimsGuide.pdf` in the knowledge base supplies.

### 1.9 RAG integration points

| Integration point | How RAG plugs in |
|---|---|
| New bounded context | **knowledge-service** (port 4007, DB `ims_knowledge`), same anatomy as the other services |
| Spec-driven routing | New `specs/openapi/knowledge.openapi.yaml`. Routes, auth and RBAC are derived from it |
| Auth | Existing JWT guard: CUSTOMER + ADMIN may ask; ADMIN only for document management and search |
| User context | user-service `internalGetUser` (existing) + policy-service **new** `internalListUserPurchases` |
| Gateway | New prefixes `/api/v1/assistant`, `/api/v1/admin/documents`, `/api/v1/admin/knowledge` |
| Frontend | Client "Assistant" page; Admin "Knowledge Base" page (documents, search, ask) |
| Harness | Automatic 401/403 probes for new ops + new BR-16..21 tests + end-to-end local pipeline test |
| Context layer | New context pack, manifest entry, glossary terms, ADR-0005 |

---

## PHASE 2 — RAG design

### 2.1 Architecture

```mermaid
flowchart TB
    subgraph Ingestion["Ingestion (admin)"]
        A[Admin uploads PDF<br/>POST /api/v1/admin/documents] --> V{validate<br/>PDF, ≤20 MB, unique}
        V --> B[(Azure Blob Storage<br/>container: insurance-documents)]
        B --> M1[(MongoDB ims_knowledge.knowledgedocuments<br/>metadata, status=UPLOADED)]
        M1 --> Q[Ingestion queue]
        Q --> D[1 Download blob] --> X[2 Extract text per page · unpdf]
        X --> CL[3 Clean: headers/footers, hyphenation, whitespace]
        CL --> CH[4 Chunk 1000 chars / 200 overlap · section + page]
        CH --> E[5 Embeddings · Azure OpenAI text-embedding-3-small]
        E --> S[(6 Azure AI Search index<br/>vector + keyword + filters)]
        S --> M2[7 MongoDB status=INDEXED, chunkCount, pageCount]
    end
    subgraph Retrieval["Question answering (client / admin)"]
        U[Question + JWT<br/>POST /api/v1/assistant/ask] --> CTX[Context builder<br/>profile + purchased policies]
        CTX --> QE[Embed question]
        QE --> HS[Hybrid search: BM25 + vector<br/>Top 10, optional semantic ranker]
        HS --> RR[Reranker: relevance + priority boosts<br/>→ Top 5]
        RR --> G{enough evidence?}
        G -- no --> FB[“I could not find this information…”]
        G -- yes --> LLM[GPT-4o · temperature 0<br/>answer only from numbered sources]
        LLM --> CIT[Citation service:<br/>parse n markers → document + page]
        CIT --> GR{grounded?<br/>≥1 valid citation}
        GR -- no --> FB
        GR -- yes --> ANS[Answer + citations]
    end
```

### 2.2 Azure services

| Service | Use | Notes |
|---|---|---|
| **Azure Blob Storage** | Original PDFs in private container `insurance-documents` | Blob name `<documentId>/<fileName>` |
| **Azure OpenAI** | `text-embedding-3-small` (1536 dims) and `gpt-4o` (chat) | Deployments named in env vars |
| **Azure AI Search** | Index `insurance-knowledge`: HNSW cosine vectors + BM25 + filters + optional semantic ranker | Created/updated automatically at startup |
| **MongoDB** | Document **metadata only** | Chunks and vectors live in Azure AI Search |

### 2.3 Azure AI Search index schema (`insurance-knowledge`)

| Field | Type | Attributes |
|---|---|---|
| `chunkId` | Edm.String | **key**, filterable |
| `documentId` | Edm.String | filterable |
| `fileName` | Edm.String | searchable, filterable, facetable |
| `text` | Edm.String | searchable (`en.microsoft` analyzer) |
| `embedding` | Collection(Edm.Single) | searchable, 1536 dims, profile `vector-profile` (HNSW, cosine) |
| `section` | Edm.String | searchable, filterable |
| `pageNumber` | Edm.Int32 | filterable, sortable |
| `category` | Edm.String | filterable, facetable |
| `planType` | Edm.String | filterable, facetable (links a document to a health plan type, for client prioritisation) |

Semantic configuration `default`: title = `fileName`, content = `text`, keywords = `section`.

### 2.4 Retrieval and prioritisation (BR-20)

1. **Auth**: JWT checked by the spec guard.
2. **User context** (customers): profile from user-service, purchases from policy-service →
   `{ role: "Client", name, policies: [{ policy: "Senior Citizen Care", planType: "SENIOR_CITIZEN", status: "ACTIVE", policyNumber }] }`.
3. **Hybrid search, top 10**: two queries merged: (a) restricted to the user's active plan types, (b) all documents.
   Admins search everything with no restriction.
4. **Rerank to top 5**: `score = relevance (semantic reranker score if enabled, else normalised hybrid score) + boost`, where boost is
   **1. purchased active policy docs (+0.30)**, 2. other purchased policies (+0.15), 3. claims guide when the question is about claims (+0.20), 4. general docs (FAQ, coverage rules) (+0.05).
5. **Evidence gate**: no results, or best relevance below `RAG_MIN_RELEVANCE`, means the fallback answer, and GPT is not called.
6. **GPT-4o** with a strict system prompt: answer only from sources `[1]..[5]`, cite every claim as `[n]`, otherwise reply with the exact fallback sentence.
7. **Citation service** maps `[n]` to `{ fileName, pageNumber, section, documentId }` and drops invalid numbers. An answer with zero valid citations is replaced by the fallback (BR-16/17).

### 2.5 Provider modes

| `RAG_PROVIDER` | Storage | Embeddings | Vector index | Answering |
|---|---|---|---|---|
| `azure` (production) | Azure Blob | Azure OpenAI text-embedding-3-small | Azure AI Search | Azure OpenAI GPT-4o |
| `local` (dev / demo / harness) | `.data/blobs/` | Deterministic hashing vectoriser | `.data/knowledge-index.json` (hybrid cosine + BM25) | Extractive: quotes top sentences with citations |

The default is `azure` when all Azure variables are set, otherwise `local`. Local mode lets the project run and be tested with no cloud account, but it is **not** a production substitute: its answers are extractive, not generated.

---

## PHASE 3 — Project modifications

### 3.1 Module → location map (existing conventions)

| Module | Location |
|---|---|
| RAG module (microservice) | `services/knowledge-service/` |
| Document upload module | `src/handlers.js` (`uploadDocument`, …) + `src/domain/uploadRules.js` |
| Ingestion service | `src/ingestion/pipeline.js`, `src/ingestion/queue.js`, `src/ingestion/pdfExtractor.js` |
| Retrieval service | `src/retrieval/retriever.js`, `src/retrieval/userContext.js`, `src/domain/reranker.js` |
| Embedding service | `src/providers/azure/openai.js` (`embed`) + `src/providers/local/hashEmbedder.js` |
| Citation service | `src/domain/citations.js` |
| Azure adapters | `src/providers/azure/{blobStorage,openai,searchIndex}.js` |

### 3.2 Folders to create
```
services/knowledge-service/src/{domain,models,ingestion,retrieval,providers/azure,providers/local}
docs/knowledge-base/                 the 8 sample PDFs
```

### 3.3 Files to create

| File | Purpose |
|---|---|
| `specs/openapi/knowledge.openapi.yaml` | Contract for the 9 knowledge operations |
| `services/knowledge-service/package.json` | Azure SDKs, openai, unpdf, multer |
| `src/app.js`, `src/index.js`, `src/handlers.js` | Standard service anatomy |
| `src/config.js` | RAG / Azure settings and provider mode |
| `src/models/KnowledgeDocument.js` | Mongo metadata schema |
| `src/domain/uploadRules.js` | BR-18 file validation |
| `src/domain/textCleaner.js` | Text cleaning |
| `src/domain/chunker.js` | BR-19 chunking (1000/200, page + section) |
| `src/domain/reranker.js` | BR-20 prioritisation, top 10 → top 5 |
| `src/domain/promptBuilder.js` | Grounded system/user prompt |
| `src/domain/citations.js` | BR-16/17 citation extraction + grounding guard |
| `src/ingestion/pdfExtractor.js` | Per-page PDF text extraction |
| `src/ingestion/pipeline.js` | 7-step ingestion (dependency-injected) |
| `src/ingestion/queue.js` | In-process serial job queue + resume on restart |
| `src/retrieval/userContext.js` | Builds user context from user/policy services |
| `src/retrieval/retriever.js` | Hybrid search, merge, rerank, answer |
| `src/providers/index.js` | Picks azure/local implementations |
| `src/providers/azure/blobStorage.js` | Azure Blob adapter |
| `src/providers/azure/openai.js` | Azure OpenAI embeddings + GPT-4o |
| `src/providers/azure/searchIndex.js` | Azure AI Search index management, upsert, hybrid query, delete |
| `src/providers/local/*.js` | Local storage, hashing embedder, JSON vector index, extractive answerer |
| `scripts/generate-knowledge-docs.mjs` | Builds the 8 sample PDFs |
| `scripts/load-knowledge-docs.mjs` | Uploads the 8 PDFs through the admin API |
| `harness/tests/knowledge.rag.test.mjs` | BR-16..21 tests + end-to-end ingestion/retrieval test |
| `context/services/knowledge-service.context.md`, `context/adr/0005-rag-knowledge-service.md` | Context layer |
| `frontend/src/pages/client/Assistant.jsx` | Client assistant chat |
| `frontend/src/pages/admin/KnowledgeBase.jsx` | Admin documents, search and ask |

### 3.4 Files to modify (all additive)

| File | Change |
|---|---|
| `specs/requirements/requirements.yaml` | + CL-12, AD-10, AD-11 |
| `specs/requirements/business-rules.yaml` | + BR-16..BR-21 |
| `specs/openapi/policy.openapi.yaml` + `policy-service/src/handlers.js` | + `internalListUserPurchases` (read-only, internal) |
| `packages/common/src/config.js` | + `services.knowledge` URL |
| `gateway/src/routes.js` | + knowledge prefixes |
| `harness/lib.mjs` | + knowledge-service in `SERVICES` |
| `context/context-manifest.json`, `context/glossary.md` | + knowledge entries |
| `scripts/start-all.mjs` | + knowledge-service process (port 4007) |
| `docker-compose.yml`, `.env.example`, `frontend/nginx.conf` | + service, Azure env vars, 20 MB upload limit |
| `frontend/src/api.js` | `FormData` upload support |
| `frontend/src/App.jsx`, `components.jsx`, `styles.css` | + routes, nav links, chat styles |

### 3.5 MongoDB schema (`ims_knowledge.knowledgedocuments`)

```js
{
  documentId: String (uuid, unique),   fileName: String (unique),
  blobUrl: String,  blobName: String,  uploadDate: Date,  uploadedBy: String (admin user id),
  category: 'PLAN_DOCUMENT' | 'CLAIMS_GUIDE' | 'COVERAGE_RULES' | 'FAQ' | 'GENERAL',
  planType: 'INDIVIDUAL' | 'FAMILY_FLOATER' | 'SENIOR_CITIZEN' | 'CRITICAL_ILLNESS' | 'TOP_UP' | null,
  status: 'UPLOADED' | 'PROCESSING' | 'INDEXED' | 'FAILED',
  sizeBytes, contentHash (sha256), pageCount, chunkCount, embeddingModel, indexedAt, error, ingestionAttempts
}
```
No existing collection changes.

### 3.6 Azure resources required
1. **Storage account** (StorageV2, LRS) + private container `insurance-documents`. The container is also created automatically.
2. **Azure OpenAI** resource with two deployments: `text-embedding-3-small` and `gpt-4o`.
3. **Azure AI Search** service (Basic tier or above recommended; Free works for small demos). Turn on the semantic ranker to use `AZURE_SEARCH_SEMANTIC_RANKER=true`.

### 3.7 Environment variables
| Variable | Example / default |
|---|---|
| `RAG_PROVIDER` | `azure` \| `openai` \| `local` (auto-selects Azure, then OpenAI, then local) |
| `OPENAI_API_KEY` | optional standard OpenAI API key for generated answers with local storage/search |
| `OPENAI_CHAT_MODEL` | `gpt-4o-mini` (default when using the standard OpenAI API) |
| `AZURE_STORAGE_CONNECTION_STRING` | from Storage account → Access keys |
| `AZURE_STORAGE_CONTAINER` | `insurance-documents` |
| `AZURE_OPENAI_ENDPOINT` | `https://<name>.openai.azure.com` |
| `AZURE_OPENAI_API_KEY` | key |
| `AZURE_OPENAI_API_VERSION` | `2024-10-21` |
| `AZURE_OPENAI_EMBEDDING_DEPLOYMENT` | `text-embedding-3-small` |
| `AZURE_OPENAI_CHAT_DEPLOYMENT` | `gpt-4o` |
| `AZURE_SEARCH_ENDPOINT` | `https://<name>.search.windows.net` |
| `AZURE_SEARCH_API_KEY` | admin key |
| `AZURE_SEARCH_INDEX` | `insurance-knowledge` |
| `AZURE_SEARCH_SEMANTIC_RANKER` | `false` |
| `RAG_CHUNK_SIZE` / `RAG_CHUNK_OVERLAP` | `1000` / `200` |
| `RAG_RETRIEVE_TOP_K` / `RAG_ANSWER_TOP_N` | `10` / `5` |
| `RAG_MAX_UPLOAD_MB` | `20` |

### 3.8 API routes (`knowledge.openapi.yaml`)
| Operation | Endpoint | Access |
|---|---|---|
| `askAssistant` | `POST /api/v1/assistant/ask` | CUSTOMER, ADMIN |
| `getAssistantContext` | `GET /api/v1/assistant/context` | CUSTOMER, ADMIN |
| `uploadDocument` | `POST /api/v1/admin/documents` (multipart) | ADMIN |
| `listDocuments` | `GET /api/v1/admin/documents` | ADMIN |
| `getDocument` | `GET /api/v1/admin/documents/{id}` | ADMIN |
| `deleteDocument` | `DELETE /api/v1/admin/documents/{id}` | ADMIN |
| `reindexDocument` | `POST /api/v1/admin/documents/{id}/reindex` | ADMIN |
| `searchKnowledge` | `POST /api/v1/admin/knowledge/search` | ADMIN |
| `knowledgeStatus` | `GET /api/v1/admin/knowledge/status` | ADMIN |
| + `internalListUserPurchases` | `GET /internal/users/{userId}/purchases` (policy-service) | internal |

### 3.9 Frontend screens
- **Client → "Ask Assistant"** (`/assistant`): chat with suggested questions, a "prioritising your policies" banner, an answer with numbered citation chips (document · page), and a clear "not found" state.
- **Admin → "Knowledge Base"** (`/admin/knowledge`) with three tabs:
  - **Documents**: upload (PDF, category, plan type), table with live status, Reindex and Delete.
  - **Search**: query all documents with category and plan filters, ranked passages with document, page and score.
  - **Ask**: GPT answers over all documents with citations, for questions like "Which plans cover maternity?".
