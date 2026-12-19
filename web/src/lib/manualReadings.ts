import { parseDate } from './csv';

/** Medidor de uma linha do rateio, como a planilha precisa para achar a unidade. */
export interface ManualTarget {
  meterId: string;
  medidor: string;
  bloco: string;
  unidade: string;
}

export interface SheetMatch {
  /** meterId → leitura e data (data só quando a planilha traz). */
  values: Map<string, { value: number; time?: string }>;
  errors: string[];
}

const norm = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/** "141,175", "1.234,5" ou "141.175" → número. Vazio → null. */
export function parseReadingValue(raw: string | undefined): number | null {
  const s = String(raw ?? '').trim();
  if (!s) return null;
  const n = Number(s.includes(',') ? s.replace(/\./g, '').replace(',', '.') : s);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

/** Chaves pelas quais uma unidade pode aparecer na planilha: "1/101", "1 · 101", "1-101", "101". */
function unitKeys(t: ManualTarget): string[] {
  const b = norm(t.bloco);
  const u = norm(t.unidade);
  const keys = [`${b}/${u}`, `${b} · ${u}`, `${b}-${u}`, `${b} ${u}`, `${b}${u}`];
  return b ? keys : [u];
}

/**
 * Casa as linhas de uma planilha com os medidores do condomínio. Aceita as colunas
 * medidor (ou dispositivo), apartamento (ou unidade), bloco, valor (ou leitura) e data_hora (opcional).
 * Linhas com valor em branco são ignoradas.
 */
export function matchSheet(rows: string[][], targets: ManualTarget[]): SheetMatch {
  const errors: string[] = [];
  const values = new Map<string, { value: number; time?: string }>();
  if (rows.length < 2) return { values, errors: ['A planilha está vazia'] };
  const header = rows[0].map(norm);
  // Procura pelos nomes em ordem de preferência ("apartamento" antes de "unidade", que também é a unidade de medida).
  const col = (...names: string[]) => {
    for (const n of names) {
      const i = header.findIndex((h) => h === n || h.startsWith(n));
      if (i >= 0) return i;
    }
    return -1;
  };
  const cMeter = col('medidor', 'dispositivo', 'device');
  const cUnit = col('apartamento', 'unidade', 'apto');
  const cBlock = col('bloco', 'torre');
  const cValue = col('valor', 'leitura');
  const cTime = col('data_hora', 'data');
  if (cValue < 0) return { values, errors: ['Falta a coluna "valor" (ou "leitura")'] };
  if (cMeter < 0 && cUnit < 0) return { values, errors: ['Falta a coluna "medidor" ou "apartamento"'] };

  const byMeter = new Map(targets.map((t) => [norm(t.medidor), t]));
  const byUnit = new Map<string, ManualTarget[]>();
  for (const t of targets) for (const k of unitKeys(t)) byUnit.set(k, [...(byUnit.get(k) ?? []), t]);

  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    if (!r.some((c) => c.trim())) return;
    const value = parseReadingValue(r[cValue]);
    if (value === null) return;
    if (Number.isNaN(value)) {
      errors.push(`Linha ${line}: valor inválido "${r[cValue]}"`);
      return;
    }
    let target = cMeter >= 0 ? byMeter.get(norm(r[cMeter] ?? '')) : undefined;
    if (!target && cUnit >= 0) {
      const unit = norm(r[cUnit] ?? '');
      const block = cBlock >= 0 ? norm(r[cBlock] ?? '') : '';
      const found = byUnit.get(block ? `${block}/${unit}` : unit) ?? [];
      if (found.length > 1) {
        errors.push(`Linha ${line}: a unidade "${r[cUnit]}" tem mais de um medidor; informe a coluna medidor`);
        return;
      }
      target = found[0];
    }
    if (!target) {
      errors.push(`Linha ${line}: medidor/unidade não encontrado neste condomínio`);
      return;
    }
    let time: string | undefined;
    if (cTime >= 0 && r[cTime]?.trim()) {
      const t = parseDate(r[cTime].trim());
      if (!t) {
        errors.push(`Linha ${line}: data inválida "${r[cTime]}"`);
        return;
      }
      time = t;
    }
    values.set(target.meterId, { value, time });
  });
  return { values, errors };
}
