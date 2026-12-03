# Context Pack — knowledge-service (RAG assistant)

**Purpose:** Insurance knowledge assistant. Admins manage policy PDFs; an ingestion pipeline indexes them; customers and admins ask questions answered **only** from retrieved passages, with citations.
**Spec:** `specs/openapi/knowledge.openapi.yaml`. Design: `docs/RAG_INTEGRATION.md`. ADR-0005.
**Database:** `ims_knowledge` · collection `knowledgedocuments` (**metadata only**)
**External:** Azure Blob Storage (container `insurance-documents`), Azure OpenAI (`text-embedding-3-small`, `gpt-4o`), Azure AI Search (index `insurance-knowledge`)
**Depends on:** user-service `internalGetUser`, policy-service `internalListUserPurchases` (user context)

## Pipelines
```
Upload  : validate (BR-18) → Blob put → Mongo UPLOADED → queue
Ingest  : blob get → unpdf per-page text → clean → chunk 1000/200 (BR-19) → embed → index upsert → Mongo INDEXED
Ask     : JWT → user context → embed question → hybrid search top 10 (+ owned-plan query) → rerank top 5 (BR-20)
          → evidence gate → GPT-4o (temperature 0) → citations + grounding guard (BR-16/17)
Delete  : index vectors → blob → metadata (BR-21)
```

## Invariants you must preserve
- BR-16: the only non-grounded reply is exactly `FALLBACK_ANSWER` (`domain/constants.js`). Never return model text without ≥1 valid citation.
- BR-17: citations come from `domain/citations.js`; never trust numbers the model invents (invalid `[n]` are stripped).
- BR-18: PDF magic bytes + extension + 20 MB + unique name/content. multer runs **inside** the handler, so the spec guard (auth/RBAC) runs before any bytes are accepted.
- BR-20: customer boosts are in `domain/reranker.js` (`BOOSTS`); admins get no boosts.
- BR-21: delete order is vectors → blob → metadata. Deleting while PROCESSING returns 409.
- Provider code (`providers/azure/*`) holds **no business logic**; all rules live in `domain/` (pure, harness-tested).
- `getProviders()` is lazy: importing the service must never require Azure credentials (the harness builds the app in-process).

## Provider modes
- `azure`: production (auto-selected when all `AZURE_*` variables are set).
- `local`: hashing embedder + JSON index in `.data/` + extractive answers. For dev, demo and harness only; not a production substitute.

## Gotchas
- Azure AI Search hybrid scores (RRF) are only comparable within one query; the evidence gate uses absolute scores only when the semantic ranker is on (`relevance = rerankerScore / 4`).
- The index schema is created/updated at startup (`index.ensure()`). Changing `embedding` dimensions requires a new index name.
- Scanned (image-only) PDFs produce no text, so ingestion FAILS with a clear message. Add OCR (Azure AI Document Intelligence) if needed.

## Operations

<!-- AUTO-GENERATED:operations START (npm run context:sync) -->

Spec: `specs/openapi/knowledge.openapi.yaml` (v1.1.0)

| operationId | Endpoint | Access | Requirements | Rules |
|---|---|---|---|---|
| `askAssistant` | `POST /api/v1/assistant/ask` | CUSTOMER, ADMIN | CL-12, AD-11 | BR-16, BR-17, BR-20, BR-30, BR-31 |
| `getAssistantContext` | `GET /api/v1/assistant/context` | CUSTOMER, ADMIN | CL-12 | BR-20 |
| `listDocuments` | `GET /api/v1/admin/documents` | ADMIN | AD-10 | — |
| `uploadDocument` | `POST /api/v1/admin/documents` | ADMIN | AD-10 | BR-18, BR-19 |
| `getDocument` | `GET /api/v1/admin/documents/{id}` | ADMIN | AD-10 | — |
| `deleteDocument` | `DELETE /api/v1/admin/documents/{id}` | ADMIN | AD-10 | BR-21 |
| `reindexDocument` | `POST /api/v1/admin/documents/{id}/reindex` | ADMIN | AD-10 | BR-19 |
| `searchKnowledge` | `POST /api/v1/admin/knowledge/search` | ADMIN | AD-11 | — |
| `knowledgeStatus` | `GET /api/v1/admin/knowledge/status` | ADMIN | AD-10, AD-11 | — |
| `internalRetrievePassages` | `POST /internal/knowledge/retrieve` | internal | NFR-02, CL-13 | BR-24 |

<!-- AUTO-GENERATED:operations END -->

## Guardrails and answer validation (BR-30, BR-31)
- `src/domain/guardrails.js` (pure): `validateQuestion` runs in `askAssistant` before retrieval (PROMPT_INJECTION, RECORD_ACCESS for customers, PII, OFF_TOPIC, INVALID) and returns a fixed message with no model call; `validateAnswer` runs in `retriever.answerQuestion` after `groundAnswer` and removes sentences whose figures or policy numbers are not supported by the cited passages, masks identifiers, and falls back to the BR-16 answer when no cited sentence remains.
- `docs/knowledge-base/KYCAndClaimRules.pdf` (category GENERAL) holds the KYC guidelines, amount tiers and repeat-claim rule used by RAG.
