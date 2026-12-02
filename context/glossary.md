# Domain Glossary (ubiquitous language)

| Term | Meaning | Owner service |
|---|---|---|
| **Customer** | End user who buys insurance (role `CUSTOMER`) | user |
| **Admin** | Insurer staff operating the back office (role `ADMIN`) | user |
| **Health plan (product)** | A catalog product, e.g. "Family Health Floater". Plan type (`category`): `INDIVIDUAL`, `FAMILY_FLOATER`, `SENIOR_CITIZEN`, `CRITICAL_ILLNESS`, `TOP_UP`. Has rating parameters & eligibility limits. Status `ACTIVE/INACTIVE/RETIRED` | policy |
| **Purchase (policy holding)** | A customer's instance of a product. `PENDING_PAYMENT → ACTIVE → EXPIRED/CANCELLED` | policy |
| **Policy number** | Unique id issued on activation, `POL-<CAT>-<YYYY>-<8 digits>` | policy |
| **Sum insured (SI)** | Max total payout under a purchase | policy |
| **Rate per thousand** | Annual base premium per 1,000 of SI | policy → premium |
| **Quote** | Server-computed premium + breakdown for a given input, valid 30 min | premium |
| **Family floater** | One shared sum insured for up to 6 members; +45% premium per extra member | premium |
| **PED** | Pre-existing disease (diabetes, BP…); adds a loading and has waiting periods | premium |
| **Loading** | Percentage surcharge for a risk (smoker, pre-existing disease) or add-on | premium |
| **Add-on / Rider** | Optional extra cover with a `loadingPct` | policy/premium |
| **Term discount** | Discount for multi-year terms | premium |
| **Payment** | One attempt to collect a purchase's premium. `INITIATED → SUCCESS/FAILED` | payment |
| **Idempotency-Key** | Client-generated key making payment retries safe | payment |
| **Claim** | Request for payout. `SUBMITTED → UNDER_REVIEW → APPROVED/REJECTED` | claims |
| **Timeline** | Append-only audit list of claim status changes | claims |
| **Notification** | Inbox item (+ optional EMAIL/SMS) for a user or broadcast | notification |
| **Correlation id** | `x-correlation-id` trace id carried across all services | common |
| **Internal API** | `/internal/*` service-to-service endpoints, `x-internal-key` auth, never routed by the gateway | all |
| **RAG** | Retrieval-augmented generation: answer from retrieved document passages, not model memory | knowledge |
| **Knowledge document** | Admin-uploaded PDF (plan wording, claims guide, coverage rules, FAQ); metadata in Mongo, file in Blob | knowledge |
| **Chunk** | ≤1000-char passage with 200-char overlap, page number and section, embedded and indexed | knowledge |
| **Hybrid search** | Keyword (BM25) + vector (cosine) retrieval fused by Azure AI Search | knowledge |
| **Grounded answer** | Answer whose every statement cites a retrieved passage `[n]`; otherwise the fallback sentence | knowledge |
