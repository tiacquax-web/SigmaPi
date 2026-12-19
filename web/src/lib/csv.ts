/** Lê CSV de leituras (separador ; ou ,) com colunas: dispositivo, data_hora, metrica, valor[, unidade]. */
export interface ParsedReading {
  externalDeviceId: string;
  time: string;
  metric: string;
  value: number;
  unit?: string;
}

export function parseReadingsCsv(text: string): { readings: ParsedReading[]; errors: string[] } {
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return { readings: [], errors: ['Arquivo vazio'] };
  const sep = lines[0].includes(';') ? ';' : ',';
  const first = lines[0].toLowerCase();
  const hasHeader = /dispositivo|device|metric|valor|value/.test(first);
  const readings: ParsedReading[] = [];
  const errors: string[] = [];
  lines.slice(hasHeader ? 1 : 0).forEach((line, i) => {
    const [dev, when, metric, value, unit] = line.split(sep).map((c) => c.trim().replace(/^"|"$/g, ''));
    const raw = String(value ?? '').trim();
    // "1.234,56" e "141,175" (vírgula decimal) ou "141.175" (ponto decimal, sem vírgula).
    const n = raw === '' ? NaN : Number(raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw);
    const t = parseDate(when);
    if (!dev || !metric || !t || Number.isNaN(n)) {
      errors.push(`Linha ${i + (hasHeader ? 2 : 1)}: dados incompletos ou inválidos`);
      return;
    }
    readings.push({ externalDeviceId: dev, time: t, metric, value: n, unit: unit || undefined });
  });
  return { readings, errors };
}

/** Aceita ISO 8601 ou dd/mm/aaaa hh:mm[:ss]. */
export function parseDate(s: string | undefined): string | null {
  if (!s) return null;
  const br = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  const d = br ? new Date(+br[3], +br[2] - 1, +br[1], +(br[4] ?? 0), +(br[5] ?? 0), +(br[6] ?? 0)) : new Date(s);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
