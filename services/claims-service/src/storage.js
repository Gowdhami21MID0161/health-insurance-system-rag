// Private storage for claim documents: Azure Blob Storage when AZURE_STORAGE_CONNECTION_STRING is set
// (container CLAIM_DOCUMENTS_CONTAINER, default "claim-documents"), otherwise a local folder.
import fs from 'node:fs/promises';
import path from 'node:path';
import { BlobServiceClient } from '@azure/storage-blob';
import { logger } from '@ims/common';

function azure(connectionString, container) {
  const client = BlobServiceClient.fromConnectionString(connectionString).getContainerClient(container);
  let ensured = null;
  const ensure = () => (ensured ??= client.createIfNotExists()); // private: no public access option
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
export function getStorage() {
  if (!storage) {
    const cs = process.env.AZURE_STORAGE_CONNECTION_STRING;
    storage = cs
      ? azure(cs, process.env.CLAIM_DOCUMENTS_CONTAINER || 'claim-documents')
      : local(path.resolve(process.env.CLAIM_DOCUMENTS_DIR || path.join(process.env.RAG_LOCAL_DATA_DIR || '.data', 'claim-documents')));
    logger.info({ storage: storage.name }, 'Claim document storage ready');
  }
  return storage;
}
