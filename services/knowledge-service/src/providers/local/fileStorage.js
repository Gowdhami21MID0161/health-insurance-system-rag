// Local blob-storage substitute: files under <dataDir>/blobs/<container>/. Dev / tests only.
import fs from 'node:fs';
import path from 'node:path';

export function createFileStorage({ dir, container }) {
  const root = path.resolve(dir, 'blobs', container);
  const full = (blobName) => {
    const p = path.resolve(root, blobName);
    if (!p.startsWith(root + path.sep)) throw new Error('Invalid blob name'); // path traversal guard
    return p;
  };
  return {
    name: 'local-file-storage',
    async put(blobName, buffer) {
      const p = full(blobName);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, buffer);
      return { url: `local://${container}/${blobName}` };
    },
    async get(blobName) { return fs.readFileSync(full(blobName)); },
    async delete(blobName) {
      fs.rmSync(full(blobName), { force: true });
      fs.rmSync(path.dirname(full(blobName)), { recursive: true, force: true });
    },
  };
}
