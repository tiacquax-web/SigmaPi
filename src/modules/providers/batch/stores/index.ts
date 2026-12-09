import { BatchSettings, ObjectStore } from '../object-store.js';
import { AzureStore } from './azure.store.js';
import { GcsStore } from './gcs.store.js';
import { LocalStore } from './local.store.js';
import { S3Store } from './s3.store.js';

export function createObjectStore(s: BatchSettings, credentials: Record<string, string>): ObjectStore {
  switch (s.driver) {
    case 's3':
      return new S3Store(s, credentials);
    case 'azure':
      return new AzureStore(s, credentials);
    case 'gcs':
      return new GcsStore(s, credentials);
    case 'local':
      return new LocalStore(s);
    default:
      throw new Error(`Destino de arquivos desconhecido: ${String((s as BatchSettings).driver)}`);
  }
}
