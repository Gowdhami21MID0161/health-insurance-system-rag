// KYC I/O: private file storage (Azure Blob or local folder), PDF text extraction, optional AI transcription
// of images (the model only transcribes; BR-25 rules decide), and KYC guidelines retrieved by RAG.
import fs from 'node:fs/promises';
import path from 'node:path';
import { BlobServiceClient } from '@azure/storage-blob';
import { getDocumentProxy, extractText } from 'unpdf';
import { AzureOpenAI, OpenAI } from 'openai';
import { config, serviceClient, logger } from '@ims/common';

// ------------------------------------------------------------------ storage
function azure(connectionString, container) {
  const client = BlobServiceClient.fromConnectionString(connectionString).getContainerClient(container);
  let ensured = null;
  const ensure = () => (ensured ??= client.createIfNotExists()); // private container
  return {
    name: `azure-blob:${container}`,
    async put(blobName, buffer, contentType) {
      await ensure();
      await client.getBlockBlobClient(blobName).uploadData(buffer, { blobHTTPHeaders: { blobContentType: contentType } });
    },
    get: (blobName) => client.getBlockBlobClient(blobName).downloadToBuffer(),
    delete: (blobName) => client.getBlockBlobClient(blobName).deleteIfExists({ deleteSnapshots: 'include' }),
  };
}

function local(dir) {
  const full = (blobName) => {
    const p = path.resolve(dir, blobName);
    if (!p.startsWith(path.resolve(dir))) throw new Error('Invalid document path');
    return p;
  };
  return {
    name: 'local-files',
    async put(blobName, buffer) {
      await fs.mkdir(path.dirname(full(blobName)), { recursive: true });
      await fs.writeFile(full(blobName), buffer);
    },
    get: (blobName) => fs.readFile(full(blobName)),
    delete: (blobName) => fs.rm(full(blobName), { force: true }),
  };
}

let storage;
export function getKycStorage() {
  if (!storage) {
    const cs = process.env.AZURE_STORAGE_CONNECTION_STRING;
    storage = cs
      ? azure(cs, process.env.KYC_DOCUMENTS_CONTAINER || 'kyc-documents')
      : local(path.resolve(process.env.KYC_DOCUMENTS_DIR || path.join(process.env.RAG_LOCAL_DATA_DIR || '.data', 'kyc-documents')));
    logger.info({ storage: storage.name }, 'KYC document storage ready');
  }
  return storage;
}

// ------------------------------------------------------------------ text
export async function pdfText(buffer) {
  const pdf = await getDocumentProxy(new Uint8Array(buffer));
  try {
    const { text } = await extractText(pdf, { mergePages: true });
    return Array.isArray(text) ? text.join('\n') : text;
  } finally {
    await pdf.destroy?.();
  }
}

let llm;
function getLlm() {
  if (llm !== undefined) return llm;
  const e = process.env;
  if ((e.CLAIMS_AI_PROVIDER || '').toLowerCase() === 'local') llm = null;
  else if (e.AZURE_OPENAI_ENDPOINT && e.AZURE_OPENAI_API_KEY) {
    llm = { model: e.CLAIMS_AI_DEPLOYMENT || e.AZURE_OPENAI_CHAT_DEPLOYMENT || 'gpt-4o', client: new AzureOpenAI({ endpoint: e.AZURE_OPENAI_ENDPOINT, apiKey: e.AZURE_OPENAI_API_KEY, apiVersion: e.AZURE_OPENAI_API_VERSION || '2024-10-21', maxRetries: 2, timeout: 60_000 }) };
  } else if (e.OPENAI_API_KEY) {
    llm = { model: e.OPENAI_CHAT_MODEL || 'gpt-4o-mini', client: new OpenAI({ apiKey: e.OPENAI_API_KEY, maxRetries: 2, timeout: 60_000 }) };
  } else llm = null;
  return llm;
}

const OCR_PROMPT = 'Transcribe ALL text printed on this identity / address document exactly as written, line by line, keeping labels such as "Name:", "Date of Birth:", "Address:". Do not explain, summarise, correct or guess unreadable characters (write ? instead). Output plain text only.';

/** Text of a KYC file and how it was obtained ('pdf-text' | 'ai-transcription' | 'none'). */
export async function documentText(buffer, contentType) {
  if (contentType === 'application/pdf') {
    try { return { text: await pdfText(buffer), source: 'pdf-text' }; } catch (err) {
      logger.warn({ err: err.message }, 'KYC: PDF text extraction failed');
      return { text: '', source: 'none' };
    }
  }
  const model = getLlm();
  if (!model) return { text: '', source: 'none' };
  try {
    const res = await model.client.chat.completions.create({
      model: model.model, temperature: 0, max_tokens: 800,
      messages: [{ role: 'user', content: [{ type: 'text', text: OCR_PROMPT }, { type: 'image_url', image_url: { url: `data:${contentType};base64,${buffer.toString('base64')}` } }] }],
    });
    return { text: String(res.choices?.[0]?.message?.content || ''), source: 'ai-transcription' };
  } catch (err) {
    logger.warn({ err: err.message }, 'KYC: image transcription unavailable');
    return { text: '', source: 'none' };
  }
}

// ------------------------------------------------------------------ RAG: KYC guidelines from the knowledge base
export async function kycGuidelines(documentLabel) {
  try {
    const out = await serviceClient(config.services.knowledge, { timeoutMs: 15_000 })
      .post('/internal/knowledge/retrieve', { query: `KYC verification: acceptable ${documentLabel}, identity and address proof rules, name and date of birth match, document validity`, top: 4 });
    return (out.results || []).slice(0, 4).map((p, i) => ({ n: i + 1, fileName: p.fileName, pageNumber: p.pageNumber, snippet: String(p.text || '').slice(0, 500) }));
  } catch (err) {
    logger.warn({ err: err.message }, 'KYC guidelines unavailable (knowledge-service)');
    return [];
  }
}
