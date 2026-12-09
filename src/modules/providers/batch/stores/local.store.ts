import { readdir, readFile, stat } from 'fs/promises';
import { join, relative, resolve, sep } from 'path';
import { BatchSettings, ObjectStore, StoredObject } from '../object-store.js';

/** Diretório local: útil para testes ou para importar arquivos baixados manualmente. */
export class LocalStore implements ObjectStore {
  private readonly root: string;

  constructor(s: BatchSettings) {
    if (!s.path) throw new Error('local: informe settings.batch.path');
    this.root = resolve(s.path);
  }

  async list(prefix: string): Promise<StoredObject[]> {
    const out: StoredObject[] = [];
    const walk = async (dir: string) => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) await walk(full);
        else {
          const key = relative(this.root, full).split(sep).join('/');
          if (prefix && !key.startsWith(prefix)) continue;
          const st = await stat(full);
          out.push({ key, size: st.size, etag: `${st.size}-${st.mtimeMs}`, lastModified: st.mtime });
        }
      }
    };
    await walk(this.root);
    return out;
  }

  async get(key: string): Promise<Buffer> {
    const full = resolve(this.root, key);
    if (!full.startsWith(this.root + sep)) throw new Error('Caminho fora do diretório configurado');
    return readFile(full);
  }
}
