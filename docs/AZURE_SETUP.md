# Azure Setup for the Insurance Assistant (RAG)

The assistant supports three modes:

| Mode | When | What you get |
|---|---|---|
| **Local** (default, no API key) | Neither `OPENAI_API_KEY` nor the full Azure configuration is set | Everything works offline: upload, index, search, ask. Answers **quote** the documents (no GPT). Good for development and demos. |
| **OpenAI API** | `OPENAI_API_KEY` is set and Azure is not selected | Local document storage, embeddings and search, with generated answers from the OpenAI API. |
| **Azure** (production) | All `AZURE_*` variables are set, or `RAG_PROVIDER=azure` | Azure Blob Storage + Azure OpenAI (`text-embedding-3-small`, `gpt-4o`) + Azure AI Search. Real generated answers with citations. |

### Use an OpenAI API key without Azure

Set `OPENAI_API_KEY` in the project `.env` file. Optionally set `OPENAI_CHAT_MODEL` (defaults to `gpt-4o-mini`). The key stays on the knowledge-service and is never sent to the browser. Upload/index documents as usual; storage and retrieval remain local while the model generates grounded answers. API usage is billed by OpenAI.

You need **three Azure resources**. The portal's menus get renamed from time to time, so if a label below doesn't match exactly, look for the nearest equivalent.

---

## 0. Resource group
Azure Portal → **Resource groups** → **Create** → name `securelife-rg`, pick a region (use the same region for everything; check that the region offers `gpt-4o` and `text-embedding-3-small`).

## 1. Azure Blob Storage (yes, create it)
1. **Storage accounts → Create**: resource group `securelife-rg`, name e.g. `securelifedocs` (lowercase, globally unique), performance **Standard**, redundancy **LRS**.
2. Leave "Allow anonymous blob access" **disabled**. The documents must stay private.
3. After creation: **Security + networking → Access keys → Show → copy "Connection string"**.
4. The container `insurance-documents` is **created automatically** on the first upload (private). You can also create it yourself under **Data storage → Containers**.

```
AZURE_STORAGE_CONNECTION_STRING=DefaultEndpointsProtocol=https;AccountName=securelifedocs;AccountKey=...;EndpointSuffix=core.windows.net
AZURE_STORAGE_CONTAINER=insurance-documents
```

## 2. Azure OpenAI
1. Create an **Azure OpenAI** resource (in newer portals this is done through **Azure AI Foundry**) in `securelife-rg`.
2. Open it → **Keys and Endpoint** → copy **Endpoint** and **Key 1**.
3. Deploy two models (**Model deployments / Deployments → Deploy model**):
   - `text-embedding-3-small` with deployment name **`text-embedding-3-small`**
   - `gpt-4o` with deployment name **`gpt-4o`**

   If you choose other deployment names, put them in the variables below.

```
AZURE_OPENAI_ENDPOINT=https://<your-resource>.openai.azure.com
AZURE_OPENAI_API_KEY=<key 1>
AZURE_OPENAI_API_VERSION=2024-10-21
AZURE_OPENAI_EMBEDDING_DEPLOYMENT=text-embedding-3-small
AZURE_OPENAI_CHAT_DEPLOYMENT=gpt-4o
```

## 3. Azure AI Search
1. **AI Search → Create**: resource group `securelife-rg`, name e.g. `securelife-search`.
   Pricing tier: **Free** is enough to try the 8 sample documents. Use **Basic** or higher for real use.
2. Open it → copy the **Url** from the Overview page.
3. **Settings → Keys** → copy the **Primary admin key**. Admin key, not query key: the service creates the index.
4. Optional (better ranking): **Settings → Semantic ranker** → choose the free plan, then set `AZURE_SEARCH_SEMANTIC_RANKER=true`.
5. You do **not** create the index yourself. `knowledge-service` creates `insurance-knowledge` (vector + keyword + filters) at startup.

```
AZURE_SEARCH_ENDPOINT=https://securelife-search.search.windows.net
AZURE_SEARCH_API_KEY=<primary admin key>
AZURE_SEARCH_INDEX=insurance-knowledge
AZURE_SEARCH_SEMANTIC_RANKER=false
```

## 4. Put the values in `.env` and start
1. In the project folder: copy `.env.example` to `.env` (PowerShell: `Copy-Item .env.example .env`) and paste the values above.
2. `npm start`. The knowledge-service log shows `RAG providers ready ... mode: "azure"`.
3. In another window: `npm run knowledge:load` uploads the 8 PDFs to Blob Storage and indexes them in Azure AI Search.
4. Admin portal → **Knowledge Base**: the status card shows **☁️ Azure** and the chunk count.

## Security notes
- Never commit `.env`; it is already in `.gitignore`. In production, keep keys in **Azure Key Vault** or your platform's secret store.
- Prefer **Managed Identity** over keys when deploying to Azure (App Service / Container Apps): the adapters are isolated in `services/knowledge-service/src/providers/azure/`, so switching to `DefaultAzureCredential` is a local change.
- Costs: Azure OpenAI is billed per token; AI Search Basic and above, plus the semantic ranker beyond its free quota, are billed monthly. Check current Azure pricing for your region.
