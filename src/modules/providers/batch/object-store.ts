export interface StoredObject {
  key: string;
  size: number;
  etag: string;
  lastModified: Date;
}

/** Acesso mínimo a um bucket/container: listar e baixar arquivos. */
export interface ObjectStore {
  list(prefix: string): Promise<StoredObject[]>;
  get(key: string): Promise<Buffer>;
}

export type StoreDriver = 's3' | 'azure' | 'gcs' | 'local';

/**
 * Configuração do canal de entrega (connection.settings.batch). As chaves de acesso
 * ficam em connection.credentials, nunca aqui.
 */
export interface BatchSettings {
  driver: StoreDriver;
  /** Nome do bucket (S3/GCS) ou container (Azure). */
  bucket?: string;
  /** Pasta dentro do bucket onde a GroupLink grava os arquivos. */
  prefix?: string;
  /** S3: região e endpoint (ex.: https://s3.sa-east-1.amazonaws.com). */
  region?: string;
  endpoint?: string;
  /** Azure: https://<conta>.blob.core.windows.net */
  accountUrl?: string;
  /** local: diretório no servidor (testes ou arquivos copiados manualmente). */
  path?: string;
  /** Fuso das datas sem fuso explícito nos arquivos. Padrão: APP_TIMEZONE. */
  timezone?: string;
  /** water_gas (padrão) ou energy: define a métrica da coluna de leitura. */
  vertical?: 'water_gas' | 'energy';
  /**
   * Depois de quantos minutos sem leitura o dispositivo fica offline. Os arquivos chegam com
   * atraso (intervalo + atraso do Batch), então o padrão é maior que o das outras integrações.
   */
  offlineAfterMinutes?: number;
  /** Máximo de arquivos processados por rodada. */
  maxFilesPerRun?: number;
}
