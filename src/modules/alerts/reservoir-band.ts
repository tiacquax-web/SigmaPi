import { Metrics, RESERVOIR_BANDS } from '../../common/enums.js';
import type { ReadingEventItem } from '../../common/events.js';
import type { Reservoir } from '../reservoirs/entities/reservoir.entity.js';
import type { ReservoirState } from '../reservoirs/reservoirs.service.js';

const BAND_TEXT: Record<string, string> = {
  critical: 'nível crítico',
  low: 'abaixo do mínimo',
  normal: 'nível normal',
  high: 'acima do máximo',
  overflow: 'risco de transbordo',
};

const fmt = (v: number) => v.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

/** Índice da faixa na métrica reservoir_band (0 = crítico ... 4 = transbordo). */
export function bandIndex(band: ReservoirState['band']): number | null {
  const i = RESERVOIR_BANDS.indexOf(band as (typeof RESERVOIR_BANDS)[number]);
  return i < 0 ? null : i;
}

/**
 * Leituras derivadas de um reservatório para o motor de alertas: o nível em % (quando o sensor só
 * manda cm) e a faixa do nível pelas faixas do próprio reservatório, com uma mensagem legível.
 */
export function reservoirReadings(
  res: Pick<Reservoir, 'name' | 'deviceId' | 'minLevelPercent' | 'maxLevelPercent' | 'settings'>,
  state: ReservoirState,
  own: { metric: string; time: Date }[],
): { reading: ReadingEventItem; message?: string }[] {
  if (!res.deviceId || state.levelPercent === null || !state.measuredAt) return [];
  const out: { reading: ReadingEventItem; message?: string }[] = [];
  const level = state.levelPercent;
  if (!own.some((r) => r.metric === Metrics.LEVEL_PERCENT)) {
    out.push({ reading: { deviceId: res.deviceId, metric: Metrics.LEVEL_PERCENT, value: level, time: state.measuredAt, unit: '%' } });
  }
  const idx = bandIndex(state.band);
  if (idx !== null) {
    const label = res.settings?.labels?.[state.band as 'critical' | 'low' | 'high' | 'overflow'];
    const text = label || BAND_TEXT[state.band];
    const limits = `faixa normal de ${fmt(res.minLevelPercent)}% a ${fmt(res.maxLevelPercent)}%`;
    out.push({
      reading: { deviceId: res.deviceId, metric: Metrics.RESERVOIR_BAND, value: idx, time: state.measuredAt, unit: null },
      message: `${res.name} com ${fmt(level)}% (${text}; ${limits})`,
    });
  }
  return out;
}
