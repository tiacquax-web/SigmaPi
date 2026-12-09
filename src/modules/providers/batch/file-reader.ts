import { parse } from 'csv-parse/sync';
import { parquetReadObjects } from 'hyparquet';
import { gunzipSync } from 'zlib';

export const SUPPORTED_EXTENSIONS = ['.csv', '.csv.gz', '.parquet', '.parquet.gz'];

export function isSupportedFile(name: string): boolean {
  const lower = name.toLowerCase();
  return SUPPORTED_EXTENSIONS.some((ext) => lower.endsWith(ext));
}

/** Detecta o separador pela linha de cabeçalho (vírgula, ponto e vírgula ou tab). */
function detectDelimiter(text: string): string {
  const header = text.slice(0, text.indexOf('\n') === -1 ? undefined : text.indexOf('\n'));
  const counts = [',', ';', '\t'].map((d) => [d, header.split(d).length] as const);
  return counts.sort((a, b) => b[1] - a[1])[0][0];
}

/** Lê um arquivo CSV ou Parquet (opcionalmente .gz) e devolve uma lista de objetos por linha. */
export async function readTabularFile(name: string, data: Buffer): Promise<Record<string, unknown>[]> {
  const lower = name.toLowerCase();
  const buf = lower.endsWith('.gz') ? gunzipSync(data) : data;
  if (lower.includes('.parquet')) {
    const ab = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
    return (await parquetReadObjects({ file: ab })) as Record<string, unknown>[];
  }
  const text = buf.toString('utf8').replace(/^﻿/, '');
  return parse(text, {
    columns: true,
    delimiter: detectDelimiter(text),
    skip_empty_lines: true,
    trim: true,
    relax_column_count: true,
  }) as Record<string, unknown>[];
}
