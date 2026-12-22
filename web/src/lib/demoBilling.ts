import { BillingCycleDetail, BillingSettings, BillingTemplate, ExportColumn } from './billing';

type Handler = (m: RegExpMatchArray, q: URLSearchParams, body: unknown) => unknown;
interface DemoUnit {
  id: string;
  label: string;
  block: string;
  number: string;
  responsibleName: string | null;
  email: string | null;
  meters: { id: string; code: string }[];
}

const settings: BillingSettings = { modality: 'm3_medio', averageBase: 'conta', differenceMode: 'igual', excessFrom: 10, shareCredit: false, rounding: 'exato', conversionFactor: 1, serviceFee: 3.5, serviceFeeLabel: 'Taxa de leitura', chargedUnit: 'm³', toleranceDays: 3, averageCycles: 6, includeWithoutMeter: false };
const template: BillingTemplate = {
  slipTitle: 'Demonstrativo de consumo individual', slipsPerPage: 2, showHistory: true, showBreakdown: true, showBill: true, showResponsible: true, message: '',
  emailSubject: '{servico} · {referencia} · Unidade {unidade}', emailMessage: 'Olá, {responsavel}.\n\nSegue o demonstrativo de {servico} da unidade {unidade}, referente a {referencia}.',
  exportName: '', exportVolumeDigits: 3, exportEncoding: 'auto', exportIntro: [],
  exportFormat: 'csv', exportSeparator: ';', exportHeader: true, exportDecimal: ',', exportDescription: '{servico} {referencia}',
  exportColumns: [{ key: 'referencia', width: 7 }, { key: 'bloco', width: 10 }, { key: 'unidade', width: 10 }, { key: 'consumo', width: 12 }, { key: 'valor', width: 12 }],
};
const r2 = (v: number) => Math.round(v * 100) / 100;
const sum = (list: number[]) => r2(list.reduce((a, b) => a + b, 0));

/** Cobrança na demonstração: dois ciclos calculados sobre as unidades simuladas, só para consulta. */
export function registerBillingDemo(on: (method: string, pattern: string, h: Handler) => void, unitsOf: (condominiumId: string) => DemoUnit[], condoName: (id: string) => string) {
  const month = (back: number) => {
    const n = new Date();
    return new Date(n.getFullYear(), n.getMonth() - back, 1);
  };
  const ym = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const cycle = (condoId: string, back: number): BillingCycleDetail => {
    const [from, to] = [month(back), month(back - 1)];
    const units = unitsOf(condoId).filter((u) => u.meters.length);
    const volumes = units.map((_u, i) => r2(6 + ((i * 37 + back * 11) % 120) / 10));
    const unitsVolume = sum(volumes);
    const billVolume = Math.round(unitsVolume * 1.09);
    const billAmount = r2(billVolume * 14.62);
    const consumption = volumes.map((v) => r2(v * 14.62));
    const diff = units.length ? r2((billAmount - sum(consumption)) / units.length) : 0;
    const lines = units.map((u, i): BillingCycleDetail['lines'][number] => {
      const initial = 300 + i * 41;
      return {
        id: `${condoId}-${back}-${u.id}`, unitId: u.id, unit: { label: u.label, block: u.block, number: u.number, responsibleName: u.responsibleName, email: u.email, common: false },
        meters: [{ meterId: u.meters[0].id, code: u.meters[0].code, initial, initialAt: from.toISOString(), final: r2(initial + volumes[i]), finalAt: to.toISOString(), measured: volumes[i], consumption: volumes[i], situation: 'ok', source: 'leitura', suggested: null, expected: r2(volumes[i] * 0.96) }],
        overrides: {}, adjustment: null, consumption: volumes[i],
        amounts: { chargedVolume: volumes[i], consumption: consumption[i], difference: diff, fee: 3.5, adjustment: 0, breakdown: [{ label: 'Consumo', quantity: volumes[i], unitPrice: 14.62, amount: consumption[i] }, { label: 'Rateio da diferença da conta (área comum)', quantity: null, unitPrice: null, amount: diff }, { label: 'Taxa de leitura', quantity: null, unitPrice: null, amount: 3.5 }] },
        total: r2(consumption[i] + diff + 3.5), emailStatus: u.email ? 'sent' : null, emailTo: u.email, emailDetail: null, emailAt: u.email ? to.toISOString() : null, pending: false, warnings: [],
      };
    });
    const shared = r2(diff * units.length);
    return {
      id: `${condoId}~${back}`, utility: 'water', reference: ym(from), from: from.toISOString(), to: to.toISOString(), dueDate: `${ym(to)}-10`, status: 'fechado', bill: { total: billAmount, volume: billVolume, number: `00${back}482` },
      totals: { billAmount, billVolume, unitsVolume, commonVolume: 0, volumeDifference: r2(billVolume - unitsVolume), averagePrice: 14.62, consumptionAmount: sum(consumption), difference: r2(billAmount - sum(consumption)), differenceShared: shared, differenceKept: 0, fees: r2(units.length * 3.5), adjustments: 0, charged: sum(lines.map((l) => l.total)) },
      errors: [], warnings: [], revision: 1, closedAt: new Date(to.getTime() + 36e6).toISOString(), closedBy: 'Administrador', condominium: { id: condoId, name: condoName(condoId) },
      snapshot: { settings, tariff: null, mainMeter: null, measuredUnit: 'm³' }, history: [{ at: to.toISOString(), by: 'Administrador', action: 'criado', detail: 'Fechamento criado' }, { at: new Date(to.getTime() + 36e6).toISOString(), by: 'Administrador', action: 'fechado', detail: `${units.length} unidades` }], lines, sending: false,
    };
  };
  const base = '/admin/condominiums/:id/billing';
  on('GET', `${base}/cycles`, (m) => (unitsOf(m[1]).some((u) => u.meters.length) ? [1, 2] : []).map((b) => {
    const { lines, ...c } = cycle(m[1], b);
    return { ...c, units: lines.length, emailsSent: lines.filter((l) => l.emailStatus === 'sent').length, emailsFailed: 0, pending: 0 };
  }));
  on('GET', '/admin/billing/cycles/:id', (m) => {
    const [condoId, back] = decodeURIComponent(m[1]).split('~');
    return cycle(condoId, Number(back));
  });
  on('GET', `${base}/setup`, (m) => ({
    utilities: [{ utility: 'water', hasMeters: true, configured: true, tariffId: null, settings }, { utility: 'gas', hasMeters: false, configured: false, tariffId: null, settings }, { utility: 'energy', hasMeters: false, configured: false, tariffId: null, settings: { ...settings, chargedUnit: 'kWh' } }],
    tariffs: [], units: unitsOf(m[1]).map((u) => ({ unitId: u.id, label: u.label, hasMeter: !!u.meters.length, commonArea: false, idealFraction: null })),
    next: { water: { from: month(0).toISOString(), to: month(-1).toISOString(), reference: ym(month(0)) } },
  }));
  on('GET', `${base}/template`, () => ({ resolved: template, inherited: template, customized: false }));
  on('GET', '/admin/billing/export-formats', () => []);
  on('POST', `${base}/template/preview-export`, (m, _q, body) => {
    const t = body as BillingTemplate;
    const c = cycle(m[1], 1);
    const [year, month] = c.reference.split('-');
    const br = (v: number | null, d: number) => (v === null ? '' : v.toFixed(d).replace('.', t.exportDecimal === '.' ? '.' : ','));
    const rows = c.lines.slice(0, 5).map((l) => {
      const data: Partial<Record<ExportColumn, string>> = { referencia: `${month}/${year}`, mes: month, ano: year, servico: 'Água', condominio: condoName(m[1]), bloco: l.unit.block, unidade: l.unit.number, responsavel: l.unit.responsibleName ?? '', medidor: l.meters[0].code, leitura_inicial: br(l.meters[0].initial, 3), leitura_final: br(l.meters[0].final, 3), consumo: br(l.consumption, 3), valor: br(l.total, 2), descricao: `Água ${month}/${year}` };
      return t.exportColumns.map((x) => (x.key === 'texto' ? (x.text ?? '') : (data[x.key] ?? '')));
    });
    return { sample: false, reference: c.reference, total: c.lines.length, rows: [...t.exportIntro, ...(t.exportHeader && t.exportFormat !== 'fixo' ? [t.exportColumns.map((x) => x.title || (x.key === 'texto' ? '' : x.key))] : []), ...rows], error: null };
  });
  on('GET', '/admin/billing/template', () => ({ resolved: template, inherited: template, customized: false }));
  const readOnly = () => {
    throw new Error('Na demonstração a cobrança é só para consulta.');
  };
  for (const p of [`${base}/cycles`, '/admin/billing/tariffs', '/admin/billing/cycles/:id/:action']) on('POST', p, readOnly);
  for (const p of [`${base}/config/:utility`, `${base}/units`, `${base}/template`, '/admin/billing/template', '/admin/billing/tariffs/:id']) on('PUT', p, readOnly);
}
