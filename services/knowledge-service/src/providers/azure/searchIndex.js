// Azure AI Search adapter: index management, chunk upsert, hybrid (BM25 + vector) retrieval,
// metadata filtering, optional semantic reranking, delete-by-document.
import { AzureKeyCredential, SearchIndexClient } from '@azure/search-documents';

const SELECT = ['chunkId', 'documentId', 'fileName', 'text', 'section', 'pageNumber', 'category', 'planType'];
const UPSERT_BATCH = 500;
const q = (v) => `'${String(v).replace(/'/g, "''")}'`; // OData string literal

export function buildFilter({ documentId, category, planType, planTypes } = {}) {
  const parts = [];
  if (documentId) parts.push(`documentId eq ${q(documentId)}`);
  if (category) parts.push(`category eq ${q(category)}`);
  if (planType) parts.push(`planType eq ${q(planType)}`);
  if (planTypes?.length) parts.push(`search.in(planType, ${q(planTypes.join('|'))}, '|')`);
  return parts.length ? parts.join(' and ') : undefined;
}

export function indexDefinition(name, dimensions) {
  return {
    name,
    fields: [
      { name: 'chunkId', type: 'Edm.String', key: true, filterable: true },
      { name: 'documentId', type: 'Edm.String', filterable: true },
      { name: 'fileName', type: 'Edm.String', searchable: true, filterable: true, facetable: true },
      { name: 'text', type: 'Edm.String', searchable: true, analyzerName: 'en.microsoft' },
      { name: 'embedding', type: 'Collection(Edm.Single)', searchable: true, vectorSearchDimensions: dimensions, vectorSearchProfileName: 'vector-profile' },
      { name: 'section', type: 'Edm.String', searchable: true, filterable: true },
      { name: 'pageNumber', type: 'Edm.Int32', filterable: true, sortable: true },
      { name: 'category', type: 'Edm.String', filterable: true, facetable: true },
      { name: 'planType', type: 'Edm.String', filterable: true, facetable: true },
    ],
    vectorSearch: {
      algorithms: [{ name: 'hnsw-cosine', kind: 'hnsw', parameters: { metric: 'cosine', m: 4, efConstruction: 400, efSearch: 500 } }],
      profiles: [{ name: 'vector-profile', algorithmConfigurationName: 'hnsw-cosine' }],
    },
    semanticSearch: {
      defaultConfigurationName: 'default',
      configurations: [{
        name: 'default',
        prioritizedFields: { titleField: { name: 'fileName' }, contentFields: [{ name: 'text' }], keywordsFields: [{ name: 'section' }] },
      }],
    },
  };
}

export function createAzureSearchIndex({ endpoint, apiKey, indexName, semanticRanker }, { dimensions, clientOptions } = {}) {
  // clientOptions is only for wire-level tests against a local fake server; production passes nothing (HTTPS enforced).
  const indexClient = new SearchIndexClient(endpoint, new AzureKeyCredential(apiKey), clientOptions);
  const client = indexClient.getSearchClient(indexName);

  return {
    name: `azure-ai-search:${indexName}`,
    async ensure() {
      await indexClient.createOrUpdateIndex(indexDefinition(indexName, dimensions));
    },
    async upsert(chunks) {
      for (let i = 0; i < chunks.length; i += UPSERT_BATCH) {
        const res = await client.mergeOrUploadDocuments(chunks.slice(i, i + UPSERT_BATCH));
        const failed = res.results.filter((r) => !r.succeeded);
        if (failed.length) throw new Error(`Azure AI Search rejected ${failed.length} chunk(s): ${failed[0].errorMessage}`);
      }
    },
    async deleteByDocument(documentId) {
      let removed = 0;
      for (;;) {
        const page = await client.search('*', { filter: buildFilter({ documentId }), select: ['chunkId'], top: 1000 });
        const keys = [];
        for await (const r of page.results) keys.push(r.document.chunkId);
        if (!keys.length) return removed;
        await client.deleteDocuments('chunkId', keys);
        removed += keys.length;
        if (keys.length < 1000) return removed;
      }
    },
    /** Hybrid retrieval: keyword (BM25) + vector (HNSW) fused by Azure (RRF), optionally semantic-reranked. */
    async search({ text, vector, filter, top = 10 }) {
      const options = {
        top,
        select: SELECT,
        filter: buildFilter(filter),
        vectorSearchOptions: { queries: [{ kind: 'vector', vector, kNearestNeighborsCount: Math.max(top, 50), fields: ['embedding'] }] },
      };
      if (semanticRanker) {
        options.queryType = 'semantic';
        options.semanticSearchOptions = { configurationName: 'default', errorMode: 'partial' };
      }
      const res = await client.search(text, options);
      const out = [];
      for await (const r of res.results) {
        const semantic = typeof r.rerankerScore === 'number';
        out.push({
          ...r.document,
          searchScore: r.score,
          // Semantic reranker score is 0..4 (absolute); RRF hybrid scores are only comparable within one query.
          relevance: semantic ? r.rerankerScore / 4 : r.score,
          absolute: semantic,
        });
      }
      return out;
    },
    async stats() {
      return { chunks: await client.getDocumentsCount() };
    },
  };
}
