// ============================================================================
// Ingestion pipeline (dependency-injected so the harness can run it end-to-end
// with local providers):
//   1 download blob → 2 extract text → 3 clean → 4 chunk (1000/200) →
//   5 embed → 6 push vectors to the search index → 7 return metadata for Mongo
// ============================================================================
import { cleanPages } from '../domain/textCleaner.js';
import { chunkPages } from '../domain/chunker.js';
import { extractPdfPages } from './pdfExtractor.js';

export async function ingestDocument(doc, { storage, embedder, index, extract = extractPdfPages }, { chunkSize = 1000, overlap = 200, log = () => {} } = {}) {
  const buffer = await storage.get(doc.blobName); // 1
  const { pageCount, pages } = await extract(buffer); // 2
  const cleaned = cleanPages(pages); // 3
  const chunks = chunkPages(cleaned, { chunkSize, overlap }); // 4
  if (!chunks.length) throw new Error('No extractable text found in the PDF (scanned image PDFs need OCR first)');
  log({ step: 'chunked', pageCount, chunks: chunks.length });

  const vectors = await embedder.embed(chunks.map((c) => `${c.section ? `${c.section}\n` : ''}${c.text}`)); // 5
  if (vectors.length !== chunks.length) throw new Error('Embedding count does not match chunk count');

  const records = chunks.map((c, i) => ({
    chunkId: `${doc.documentId}_${String(c.index).padStart(4, '0')}`,
    documentId: doc.documentId,
    fileName: doc.fileName,
    text: c.text,
    embedding: vectors[i],
    section: c.section || '',
    pageNumber: c.pageNumber,
    category: doc.category,
    planType: doc.planType || '',
  }));
  await index.deleteByDocument(doc.documentId); // re-index replaces older chunks
  await index.upsert(records); // 6
  log({ step: 'indexed', chunks: records.length });
  return { pageCount, chunkCount: records.length, embeddingModel: embedder.model }; // 7 (caller saves to Mongo)
}
