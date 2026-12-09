import { Bucket, Storage } from '@google-cloud/storage';
import { BatchSettings, ObjectStore, StoredObject } from '../object-store.js';

/** Google Cloud Storage com service account. Credenciais: projectId, credentialsJson. */
export class GcsStore implements ObjectStore {
  private readonly bucket: Bucket;

  constructor(s: BatchSettings, credentials: Record<string, string>) {
    if (!s.bucket) throw new Error('GCS: informe settings.batch.bucket');
    if (!credentials.credentialsJson) throw new Error('GCS: informe credentials.credentialsJson');
    const storage = new Storage({
      projectId: credentials.projectId,
      credentials: JSON.parse(credentials.credentialsJson),
    });
    this.bucket = storage.bucket(s.bucket);
  }

  async list(prefix: string): Promise<StoredObject[]> {
    const [files] = await this.bucket.getFiles({ prefix: prefix || undefined });
    return files
      .filter((f) => !f.name.endsWith('/'))
      .map((f) => ({
        key: f.name,
        size: Number(f.metadata.size ?? 0),
        etag: String(f.metadata.etag ?? f.metadata.md5Hash ?? ''),
        lastModified: new Date(String(f.metadata.updated ?? 0)),
      }));
  }

  async get(key: string): Promise<Buffer> {
    const [data] = await this.bucket.file(key).download();
    return data;
  }
}
