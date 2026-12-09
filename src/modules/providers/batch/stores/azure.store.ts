import { ClientSecretCredential } from '@azure/identity';
import { BlobServiceClient, ContainerClient } from '@azure/storage-blob';
import { BatchSettings, ObjectStore, StoredObject } from '../object-store.js';

/**
 * Azure Blob Storage com App Registration (mesmo modelo que a GroupLink usa para gravar).
 * Credenciais: tenantId, clientId, clientSecret. settings.batch.accountUrl e bucket (= container).
 */
export class AzureStore implements ObjectStore {
  private readonly container: ContainerClient;

  constructor(s: BatchSettings, credentials: Record<string, string>) {
    if (!s.accountUrl || !s.bucket) throw new Error('Azure: informe settings.batch.accountUrl e bucket');
    const { tenantId, clientId, clientSecret } = credentials;
    if (!tenantId || !clientId || !clientSecret) {
      throw new Error('Azure: informe credentials.tenantId, clientId e clientSecret');
    }
    const service = new BlobServiceClient(s.accountUrl, new ClientSecretCredential(tenantId, clientId, clientSecret));
    this.container = service.getContainerClient(s.bucket);
  }

  async list(prefix: string): Promise<StoredObject[]> {
    const out: StoredObject[] = [];
    for await (const b of this.container.listBlobsFlat({ prefix: prefix || undefined })) {
      out.push({
        key: b.name,
        size: b.properties.contentLength ?? 0,
        etag: (b.properties.etag ?? '').replace(/"/g, ''),
        lastModified: b.properties.lastModified ?? new Date(0),
      });
    }
    return out;
  }

  async get(key: string): Promise<Buffer> {
    return this.container.getBlobClient(key).downloadToBuffer();
  }
}
