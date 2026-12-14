# Context Pack — knowledge-service (RAG assistant)

**Purpose:** Insurance knowledge assistant. Admins manage policy PDFs; an ingestion pipeline indexes them; customers and admins ask questions answered **only** from retrieved passages, with citations.
**Spec:** `specs/openapi/knowledge.openapi.yaml`. Design: `docs/RAG_INTEGRATION.md`. ADR-0005, ADR-0006 (LangChain).
**Database:** `ims_knowledge` · collection `knowledgedocuments` (**metadata only**)
**External:** Azure Blob Storage (container `insurance-documents`), Azure OpenAI (`text-embedding-3-small`, `gpt-4o`), Azure AI Search (index `insurance-knowledge`)
**Depends on:** user-service `internalGetUser`, policy-service `internalListUserPurchases` (user context)

## Pipelines
```
Upload  : validate (BR-18) → Blob put → Mongo UPLOADED → queue
Ingest  : blob get → unpdf per-page text → clean → chunk 1000/200 (BR-19) → embed → index upsert → Mongo INDEXED
Ask     : JWT → user context → embed question → hybrid search top 10 (+ owned-plan query) → rerank top 5 (BR-20)
          → evidence gate → GPT-4o (temperature 0) → citations + grounding guard (BR-16/17)
          (runs as a LangChain RunnableSequence: retrieval/ragChain.js, PolicyRetriever, AzureChatOpenAI)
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

Spec: `specs/openapi/knowledge.openapi.yaml` (v1.2.0)

| operationId | Endpoint | Access | Requirements | Rules |
|---|---|---|---|---|
| `askAssistant` | `POST /api/v1/assistant/ask` | CUSTOMER, ADMIN | CL-12, AD-11 | BR-16, BR-17, BR-20, BR-30, BR-31 |
| `getAssistantContext` | `GET /api/v1/assistant/context` | CUSTOMER, ADMIN | CL-12 | BR-20 |
| `listChats` | `GET /api/v1/assistant/chats` | CUSTOMER, ADMIN | CL-17, AD-15 | BR-34 |
| `createChat` | `POST /api/v1/assistant/chats` | CUSTOMER, ADMIN | CL-16, CL-17, AD-15 | BR-34 |
| `getChatHistory` | `GET /api/v1/assistant/history` | CUSTOMER, ADMIN | CL-17, AD-15 | BR-34 |
| `getChat` | `GET /api/v1/assistant/chats/{chatId}` | CUSTOMER, ADMIN | CL-17, AD-15 | BR-34 |
| `deleteChat` | `DELETE /api/v1/assistant/chats/{chatId}` | CUSTOMER, ADMIN | CL-17, AD-15 | BR-34 |
| `sendChatMessage` | `POST /api/v1/assistant/chats/{chatId}/messages` | CUSTOMER, ADMIN | CL-16, CL-17, AD-15 | BR-30, BR-33, BR-34, BR-35 |
| `listChatMemories` | `GET /api/v1/assistant/memories` | CUSTOMER, ADMIN | CL-17, AD-15 | BR-34 |
| `deleteChatMemory` | `DELETE /api/v1/assistant/memories/{memoryId}` | CUSTOMER, ADMIN | CL-17, AD-15 | BR-34 |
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

## Chatbot panel - customers and admins (CL-16, CL-17, AD-15, BR-33, BR-34, BR-35)
- Endpoints (x-roles [CUSTOMER, ADMIN]): `listChats`, `createChat`, `getChat`, `deleteChat`, `sendChatMessage`, `listChatMemories`, `deleteChatMemory` under `/api/v1/assistant/chats` and `/api/v1/assistant/memories`; chats and memories are per signed-in user. Frontend: `frontend/src/ChatWidget.jsx` - the "Need help?" button opens a chat panel on the right side of every customer page (mode customer) and every admin page (mode admin); it stays open across pages. The Ask Assistant page (`/assistant`, RAG over policy documents) is unchanged.
- Admin mode (BR-35): `src/chat/adminTools.js` - `claims_queue`, `find_customer`, `customer_overview`, `get_claim`, `get_policy` (any customer), `search_policy_docs`, `save_note`; rule planner and answers in `domain/adminChat.js`; internal endpoints `internalSearchCustomers` (user) and `internalClaimsQueue` (claims); audited as `ADMIN_CHATBOT_TOOL_CALL`; links to `/admin/claims?claim=<id>` and `/admin/customers?search=<email>`; focus also keeps the customer in focus.
- Engine `src/chat/runner.js`: LangChain `bindTools` loop (max 5 steps) over read-only tools in `src/chat/tools.js` - `my_account`, `my_policies`, `my_claims`, `get_claim`, `get_policy`, `search_policy_docs`, `save_note`. Tools use the internal user/policy/claims endpoints for the signed-in customer only; a claim/policy number owned by someone else returns "not found" (BR-33). Every tool call is audited as `CHATBOT_TOOL_CALL` with ids only.
- Solving issues: `domain/chatRecords.js` turns a claim into next steps (`claimAdvice`) and a page link (`/claims/:id`) - documents outside cover, missing documents, failed checks that "Go back and edit" can fix vs checks that cannot be fixed (waiting periods, exclusions...), "Fix and resubmit" with the 3-reopen limit; plus KYC and policy advice.
- Model: `src/chat/llm.js`. Default (docker-compose): **Ollama** (container `ims-ollama`, free open-source models in the `ollama-data` volume) with `CHAT_AI_MODEL` (default `qwen2.5:3b`) via its OpenAI-compatible API; small local models use `runWithComposer` - the rule planner runs the tools (customers also get a background snapshot: account incl. age, policies, claims) and the model writes the answer in one call. Azure OpenAI / OpenAI (`CHAT_AI_PROVIDER=azure|openai`) use the tool-calling loop. A failed local call falls back to rules for 1 minute (5 minutes for cloud). Memory embeddings: Ollama `MEMORY_EMBED_MODEL` (default `nomic-embed-text`), fallback to the RAG / local hash embedder.
- Memory (BR-34) lives in **PostgreSQL + pgvector** (compose service `postgres`, container `ims-postgres`, DB `ims_memory`, env `MEMORY_DATABASE_URL`, password `MEMORY_DB_PASSWORD`); store `src/memory/store.js` creates the schema on first use: `chat_threads` (title, summary, focus, expires_at), `chat_messages` (every message + `embedding vector` + `embedding_model`), `memories` (NOTE / CHAT_SUMMARY + embedding). Embeddings come from the RAG embedder, falling back to the local hash embedder; searches only compare rows of the same embedding model. Short term = last 12 messages across ALL the user's chats + chat summary + focus; a new chat inherits the latest chat's focus. Long term = all notes + latest / most similar earlier chat summaries (max 3) + up to 4 similar earlier user messages (cosine distance <= 0.75). Expired chats (90 days) are purged lazily (cascade deletes messages and summaries). Rules in `domain/chatMemory.js`. The single chat window loads `getChatHistory` (`/api/v1/assistant/history`).
- Guardrails: `screenChatMessage` (BR-30) blocks injection, card/Aadhaar/PAN, other people's emails/records before any tool or model call; answers pass `maskPii` (policy/claim numbers are kept).
- Tests: `harness/tests/customer.chatbot.test.mjs`.
