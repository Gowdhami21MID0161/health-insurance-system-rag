// Azure Blob Storage adapter: original PDFs live in a PRIVATE container (default "insurance-documents").
import { BlobServiceClient } from '@azure/storage-blob';

export function createAzureBlobStorage({ connectionString, container }) {
  const containerClient = BlobServiceClient.fromConnectionString(connectionString).getContainerClient(container);
  let ensured = null;
  const ensure = () => (ensured ??= containerClient.createIfNotExists()); // no public access option => private

  return {
    name: 'azure-blob',
    async put(blobName, buffer, { contentType = 'application/pdf', metadata = {} } = {}) {
      await ensure();
      const blob = containerClient.getBlockBlobClient(blobName);
      await blob.uploadData(buffer, { blobHTTPHeaders: { blobContentType: contentType }, metadata });
      return { url: blob.url };
    },
    async get(blobName) {
      return containerClient.getBlockBlobClient(blobName).downloadToBuffer();
    },
    async delete(blobName) {
      await containerClient.getBlockBlobClient(blobName).deleteIfExists({ deleteSnapshots: 'include' });
    },
  };
}
