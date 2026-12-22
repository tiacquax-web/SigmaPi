/**
 * Trava de leitura impossível. Este arquivo existe igual em src/modules/field e em web/src/lib
 * (o celular confere sem internet e o servidor confere de novo); check-reading.spec.ts garante
 * que os dois não se separem.
 */
export interface CheckPoint {
  value: number;
  time: string | Date;
}

export interface CheckInput {
  value: number;
  readAt: string | Date;
  /** Leitura anterior e, em leitura atrasada, a que já existe depois dela. */
  previous?: CheckPoint | null;
  next?: CheckPoint | null;
  /** Consumo médio por dia do próprio medidor, quando há histórico. */
  dailyAverage?: number | null;
  utility: string;
  mainMeter?: boolean;
  now?: Date;
}

/** block: não pode ser enviada. review: só entra depois da conferência. info: apenas avisa. */
export type IssueLevel = 'block' | 'review' | 'info';
export type IssueCode = 'invalid' | 'future' | 'lower' | 'above_next' | 'too_high' | 'no_change';

export interface Issue {
  code: IssueCode;
  level: IssueLevel;
}

export interface CheckResult {
  issues: Issue[];
  consumption: number | null;
  level: IssueLevel | 'ok';
}

const DAY = 86_400_000;
/** Relógio do celular adiantado: tolerância antes de recusar por estar no futuro. */
const CLOCK_SKEW_MS = 10 * 60_000;
/** Consumo diário acima da média que já é improvável. */
const HIGH_FACTOR = 5;
/** Abaixo deste consumo por dia nunca se acusa exagero (m³, ou kWh na energia). */
const FLOOR: Record<string, number> = { water: 1, gas: 1, energy: 20 };
/** Sem histórico: teto por dia para uma unidade comum. Não vale para medidor geral. */
const CAP: Record<string, number> = { water: 5, gas: 5, energy: 100 };

export function checkReading(i: CheckInput): CheckResult {
  const issues: Issue[] = [];
  const at = new Date(i.readAt).getTime();
  const now = (i.now ?? new Date()).getTime();
  if (!Number.isFinite(i.value) || i.value < 0 || i.value > 1e9 || Number.isNaN(at)) {
    return { issues: [{ code: 'invalid', level: 'block' }], consumption: null, level: 'block' };
  }
  if (at > now + CLOCK_SKEW_MS) issues.push({ code: 'future', level: 'block' });

  let consumption: number | null = null;
  if (i.previous) {
    consumption = Math.round((i.value - i.previous.value) * 1000) / 1000;
    if (consumption < 0) issues.push({ code: 'lower', level: 'review' });
    else if (consumption === 0) issues.push({ code: 'no_change', level: 'info' });
    else {
      const days = Math.max((at - new Date(i.previous.time).getTime()) / DAY, 1);
      const floor = FLOOR[i.utility] ?? FLOOR.water;
      const limit =
        i.dailyAverage !== null && i.dailyAverage !== undefined
          ? Math.max(i.dailyAverage * HIGH_FACTOR, floor)
          : i.mainMeter
            ? Infinity
            : (CAP[i.utility] ?? CAP.water);
      if (consumption / days > limit) issues.push({ code: 'too_high', level: 'review' });
    }
  }
  if (i.next && i.value > i.next.value) issues.push({ code: 'above_next', level: 'review' });

  const has = (l: IssueLevel) => issues.some((x) => x.level === l);
  return { issues, consumption, level: has('block') ? 'block' : has('review') ? 'review' : has('info') ? 'info' : 'ok' };
}
