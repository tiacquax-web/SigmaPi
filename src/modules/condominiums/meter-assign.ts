import { splitUnit } from './unit-label.js';

/** Compara nomes sem acento, caixa ou espaços repetidos ("East Side Méier" = "east side meier"). */
export function norm(s: string | null | undefined): string {
  return (s ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Bloco e número da unidade de uma linha. Sem unidade informada, o medidor geral vai para
 * "Geral" e os demais usam o nome do medidor (dá para renomear a unidade depois).
 */
export function unitOf(row: { block?: string; unit?: string; mainMeter?: boolean }, fallbackName: string): { block: string; number: string } {
  const block = (row.block ?? '').trim();
  const unit = (row.unit ?? '').trim();
  if (block && unit) return { block: block.slice(0, 50), number: unit.replace(/^(apto\.?|ap\.?|apartamento|unidade)\s*/i, '').slice(0, 50) || unit.slice(0, 50) };
  if (unit) {
    const s = splitUnit(block ? `${block} ${unit}` : unit);
    return { block: s.block.slice(0, 50), number: s.number.slice(0, 50) };
  }
  if (row.mainMeter) return { block, number: 'Geral' };
  const s = splitUnit(fallbackName.trim() || 'Sem unidade');
  return { block: (block || s.block).slice(0, 50), number: s.number.slice(0, 50) };
}

export function unitKey(condoId: string, u: { block: string; number: string }) {
  return `${condoId}|${norm(u.block)}|${norm(u.number)}`;
}
