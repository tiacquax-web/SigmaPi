import type { CondoResident, CondoResidents, ResidentBill, ResidentHome, ResidentUtility } from './resident';

type Handler = (m: RegExpMatchArray, q: URLSearchParams, body: any) => unknown;
interface DemoUnit {
  id: string;
  condominiumId: string;
  label: string;
  responsibleName: string | null;
  email: string | null;
  phone: string | null;
  meters: { id: string; code: string }[];
}
interface Deps {
  units: () => DemoUnit[];
  condoName: (id: string) => string;
  brand: () => { productName: string; logoUrl: string | null; primaryColor: string | null; supportEmail: string | null };
  photo: (visor: string) => string;
  selfReading: (unitId: string) => ResidentHome['selfReading'];
}

const DAY = 86_400_000;
const r3 = (v: number) => Math.round(v * 1000) / 1000;
const r2 = (v: number) => Math.round(v * 100) / 100;

/** Área do morador na demonstração: a primeira unidade, com ciclos do dia 1º ao fim do mês. */
export function registerResidentsDemo(on: (method: string, pattern: string, h: Handler) => void, d: Deps) {
  const fail = (message: string) => {
    throw Object.assign(new Error(message), { status: 400 });
  };
  const month = (back: number) => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth() - back, 1);
  };
  const cycleOf = (back: number) => ({ from: month(back).toISOString(), to: month(back - 1).toISOString() });
  const movedIn = month(8).toISOString();

  // ---------------------------------------------------------------- morador
  const home = () => d.units()[0];
  /** m³ do dia, sempre o mesmo para a mesma data. */
  const daily = (t: number) => {
    const n = Math.floor(t / DAY);
    const weekend = [0, 6].includes(new Date(t).getDay()) ? 0.09 : 0;
    return r3(0.29 + weekend + ((n * 7919) % 100) / 700);
  };
  const days = (back: number) => {
    const out: { time: string; value: number }[] = [];
    const end = Math.min(month(back - 1).getTime(), Date.now());
    for (const x = month(back); x.getTime() < end; x.setDate(x.getDate() + 1)) out.push({ time: x.toISOString(), value: r3(daily(x.getTime()) * Math.min(1, (Date.now() - x.getTime()) / DAY)) });
    return out;
  };
  const total = (back: number) => r3(days(back).reduce((n, x) => n + x.value, 0));
  const goals: Partial<Record<ResidentUtility, number>> = { water: 11 };
  const PRICE = 14.62;
  const FEE = 3.5;

  on('GET', '/morador', () => [
    { id: 'demo', unitLabel: home().label, condominiumName: d.condoName(home().condominiumId), startsAt: movedIn, endsAt: null, current: true, brand: { ...d.brand(), supportPhone: null } },
  ]);
  on('GET', '/morador/:id/resumo', () => {
    const cycle = cycleOf(0);
    const consumption = total(0);
    const lastReading = new Date(Date.now() - 12 * 60_000);
    const dailyAverage = r3(total(1) / days(1).length);
    const volume = r3(consumption + dailyAverage * ((Date.parse(cycle.to) - lastReading.getTime()) / DAY));
    const goal = goals.water;
    return {
      utilities: [
        {
          utility: 'water', unit: 'm3', cycle, from: cycle.from, consumption, lastReading: lastReading.toISOString(), previous: total(1), dailyAverage,
          forecast: { volume, basis: 'ritmo' }, cost: { current: r2(consumption * PRICE), forecast: r2(volume * PRICE + FEE) },
          goal: goal ? { value: goal, status: consumption > goal ? 'over' : volume > goal ? 'forecast' : 'ok' } : null,
          meters: [{ code: home().meters[0]?.code ?? '', reading: { time: lastReading.toISOString(), value: 342.118 } }],
        },
      ],
      alerts: [{ id: 'a1', severity: 'warning', status: 'resolved', message: 'Consumo contínuo durante a madrugada: pode ser um vazamento.', triggeredAt: new Date(Date.now() - 9 * DAY).toISOString(), resolvedAt: new Date(Date.now() - 8 * DAY).toISOString() }],
      selfReading: d.selfReading(home().id),
    } satisfies ResidentHome;
  });
  on('GET', '/morador/:id/ciclo', (_m, q) => {
    const back = Number(q.get('ciclo') ?? 0);
    const cycle = cycleOf(back);
    return { cycle, range: cycle, hasOlder: back < 8, utilities: [{ utility: 'water', unit: 'm3', consumption: total(back), days: days(back), swaps: [] }] };
  });
  on('GET', '/morador/:id/historico', () => [{ utility: 'water', unit: 'm3', cycles: Array.from({ length: 9 }, (_, i) => ({ back: 8 - i, ...cycleOf(8 - i), partial: i === 8, consumption: total(8 - i) })) }]);
  on('PUT', '/morador/:id/meta', (_m, _q, b) => {
    if (b.value === null) delete goals.water;
    else goals.water = b.value;
    return b;
  });
  on('GET', '/morador/:id/contas', () =>
    [1, 2, 3, 4].map((back): ResidentBill => {
      const c = cycleOf(back);
      const consumption = r2(total(back));
      const amount = r2(consumption * PRICE);
      const ym = (iso: string) => `${new Date(iso).getFullYear()}-${String(new Date(iso).getMonth() + 1).padStart(2, '0')}`;
      return { id: `conta-${back}`, utility: 'water', reference: ym(c.from), ...c, dueDate: `${ym(c.to)}-10`, consumption, unit: 'm³', total: r2(amount + FEE), estimated: false, breakdown: [{ label: 'Consumo', quantity: consumption, unitPrice: PRICE, amount }, { label: 'Taxa de leitura', quantity: null, unitPrice: null, amount: FEE }] };
    }),
  );
  const visor = [342.118, 331.704, 320.95];
  on('GET', '/morador/:id/leituras', () =>
    visor.map((value, i) => ({ id: String(i), value, readAt: new Date(month(i).getTime() + 10.5 * 3_600_000).toISOString(), status: 'accepted', source: i ? 'reader' : 'resident', hasPhoto: true, occurrence: null, meterCode: home().meters[0]?.code ?? '', utility: 'water', unit: 'm3' })),
  );
  on('GET', '/morador/:id/leituras/:reading/foto', (m) => d.photo(visor[Number(m[2])].toFixed(3).replace('.', ',').padStart(9, '0')));

  // ---------------------------------------------------------------- gestor
  let seq = 0;
  const residents = new Map<string, CondoResident[]>();
  const of = (u: DemoUnit) => {
    if (!residents.has(u.id)) {
      const i = d.units().findIndex((x) => x.id === u.id);
      const base = { phone: u.phone, startsAt: movedIn, endsAt: null, userId: null };
      residents.set(
        u.id,
        !u.responsibleName || i > 1
          ? []
          : i === 0
            ? [
                { ...base, id: 'demo', name: u.responsibleName, email: u.email, status: 'active', lastLoginAt: new Date(Date.now() - 5 * 3_600_000).toISOString() },
                { ...base, id: 'demo-antes', name: 'Paulo Reis', email: 'paulo@exemplo.com.br', status: 'ended', startsAt: month(20).toISOString(), endsAt: movedIn, lastLoginAt: movedIn },
              ]
            : [{ ...base, id: 'demo-convite', name: u.responsibleName, email: u.email, status: 'invited', lastLoginAt: null }],
      );
    }
    return residents.get(u.id)!;
  };
  const url = () => `${window.location.href.split('#')[0]}#/convite`;
  const invite = (u: DemoUnit, b: any) => {
    const list = of(u);
    const startsAt = b.since ? new Date(`${b.since}T00:00:00`).toISOString() : month(0).toISOString();
    if (b.replaceCurrent) for (const r of list) if (r.status === 'active') Object.assign(r, { status: 'ended', endsAt: startsAt });
    list.unshift({ id: `demo-${++seq}`, name: b.name || null, email: b.email || null, phone: b.phone || null, startsAt, endsAt: null, status: 'invited', lastLoginAt: null, userId: null });
    return { unitId: u.id, url: url(), email: b.send && b.email ? 'sent' : null };
  };
  const unit = (id: string) => d.units().find((u) => u.id === id) ?? fail('Unidade não encontrada')!;
  on('GET', '/admin/residents/condominiums/:id', (m): CondoResidents => ({
    defaultSince: month(0).toISOString(),
    emailConfigured: true,
    units: d.units().filter((u) => u.condominiumId === m[1]).map((u) => ({ id: u.id, label: u.label, responsibleName: u.responsibleName, email: u.email, phone: u.phone, residents: [...of(u)] })),
  }));
  on('POST', '/admin/residents/condominiums/:id/invite-all', (m, _q, b) => ({
    invites: d.units().filter((u) => u.condominiumId === m[1] && !of(u).some((r) => r.status === 'active' || r.status === 'invited')).map((u) => invite(u, { ...b, name: u.responsibleName, email: u.email, phone: u.phone })),
  }));
  on('POST', '/admin/residents/units/:id/invite', (m, _q, b) => invite(unit(m[1]), b));
  on('POST', '/admin/residents/:id/link', () => ({ url: url(), email: null }));
  on('POST', '/admin/residents/:id/end', (m, _q, b) => {
    for (const [k, list] of residents) {
      const r = list.find((x) => x.id === m[1]);
      if (!r) continue;
      if (r.status === 'active') Object.assign(r, { status: 'ended', endsAt: new Date(Date.parse(`${b.lastDay}T00:00:00`) + DAY).toISOString() });
      else residents.set(k, list.filter((x) => x !== r));
    }
    return { ok: true };
  });

  // ---------------------------------------------------------------- convite
  on('POST', '/public/convite/check', () => ({ brand: d.brand(), condominiumName: d.condoName(home().condominiumId), unitLabel: home().label, name: home().responsibleName, email: home().email, hasAccount: false }));
}
