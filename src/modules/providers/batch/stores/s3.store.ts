import { GetObjectCommand, ListObjectsV2Command, S3Client } from '@aws-sdk/client-s3';
import { BatchSettings, ObjectStore, StoredObject } from '../object-store.js';

/** AWS S3 ou compatível (MinIO, Wasabi...). Credenciais: accessKeyId, secretAccessKey. */
export class S3Store implements ObjectStore {
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(s: BatchSettings, credentials: Record<string, string>) {
    if (!s.bucket) throw new Error('S3: informe settings.batch.bucket');
    if (!credentials.accessKeyId || !credentials.secretAccessKey) {
      throw new Error('S3: informe credentials.accessKeyId e credentials.secretAccessKey');
    }
    this.bucket = s.bucket;
    this.client = new S3Client({
      region: s.region ?? 'sa-east-1',
      endpoint: s.endpoint,
      forcePathStyle: !!s.endpoint && !s.endpoint.includes('amazonaws.com'),
      credentials: { accessKeyId: credentials.accessKeyId, secretAccessKey: credentials.secretAccessKey },
    });
  }

  async list(prefix: string): Promise<StoredObject[]> {
    const out: StoredObject[] = [];
    let token: string | undefined;
    do {
      const res = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix || undefined, ContinuationToken: token }),
      );
      for (const o of res.Contents ?? []) {
        if (!o.Key || o.Key.endsWith('/')) continue;
        out.push({
          key: o.Key,
          size: o.Size ?? 0,
          etag: (o.ETag ?? '').replace(/"/g, ''),
          lastModified: o.LastModified ?? new Date(0),
        });
      }
      token = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (token);
    return out;
  }

  async get(key: string): Promise<Buffer> {
    const res = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
    const bytes = await res.Body!.transformToByteArray();
    return Buffer.from(bytes);
  }
}
