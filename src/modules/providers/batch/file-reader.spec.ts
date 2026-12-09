import { gzipSync } from 'zlib';
import { describe, expect, it } from 'vitest';
import { isSupportedFile, readTabularFile } from './file-reader.js';

describe('file-reader', () => {
  it('aceita csv, csv.gz e parquet', () => {
    expect(isSupportedFile('a/b/reading.x.csv')).toBe(true);
    expect(isSupportedFile('x.CSV.GZ')).toBe(true);
    expect(isSupportedFile('x.parquet')).toBe(true);
    expect(isSupportedFile('x.json')).toBe(false);
  });

  it('detecta separador e lê csv compactado', async () => {
    const rows = await readTabularFile('f.csv.gz', gzipSync(Buffer.from('a;b\n1;"x;y"\n')));
    expect(rows).toEqual([{ a: '1', b: 'x;y' }]);
  });
});
