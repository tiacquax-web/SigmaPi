/** Leitura feita pela IA olhando só a foto, sem saber o que foi digitado. */
export interface AiReading {
  /** Valor lido no visor. Nulo quando não deu para ler. */
  value: number | null;
  confidence: 'high' | 'medium' | 'low';
  /** Motivo curto quando não leu ou ficou em dúvida. */
  reason: string | null;
}

export type AiVerdict = 'match' | 'ai_mismatch' | 'ai_unreadable';

/**
 * Compara a IA com o valor digitado. Quem lê costuma ignorar os dígitos vermelhos (decimais), então
 * diferença menor que uma unidade inteira conta como igual. Vírgula fora do lugar não passa.
 */
export function compareAi(typed: number, ai: AiReading): AiVerdict {
  if (ai.value === null || ai.confidence === 'low') return 'ai_unreadable';
  return Math.abs(typed - ai.value) < 1 ? 'match' : 'ai_mismatch';
}

/** "00123,456" (como aparece no visor) → 123.456. Nulo quando não é um número. */
export function parseVisor(text: string | null): number | null {
  const t = text?.trim().replace(',', '.') ?? '';
  return /^\d{1,12}(\.\d{1,6})?$/.test(t) ? Number(t) : null;
}
