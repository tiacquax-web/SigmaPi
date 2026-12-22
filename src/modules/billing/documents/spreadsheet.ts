import { inkOn } from '../../branding/brand.js';
import { BillingDoc, brl, chargedUnit, dateBr, dayBr, DIFFERENCE, isEstimated, measuredUnit, MODALITY, num, periodBr, refBr, SERVICE, swapNote } from './doc-model.js';
import { buildXlsx, Cell, colName, Sheet, XlsxImage } from './xlsx.js';

const SOURCE = { leitura: 'Leitura', media: 'Média autorizada', manual: 'Informado' } as const;
const t = (value: string | null, style?: Cell['style']): Cell => ({ value, style });
const n = (value: number | null, style: Cell['style'] = 'number'): Cell => ({ value, style });

/** Planilha do cálculo: resumo, valor por unidade e leituras de cada medidor. */
export function billingSpreadsheet(d: BillingDoc, logo: XlsxImage | null): Buffer {
  const { cycle: c, brand } = d;
  const s = c.snapshot.settings!;
  const mu = measuredUnit(c);
  const cu = chargedUnit(c);
  const heading = (title: string, at = 2): Cell[][] => [
    logo ? [...Array<null>(at).fill(null), t(brand.displayName, 'title')] : [t(brand.displayName, 'title')],
    [t(title, 'title')],
    [t(`${d.condominium.name} · ${SERVICE[c.utility]} · Referência ${refBr(c.reference)} · Leituras de ${periodBr(c)}`, 'muted')],
    c.status === 'fechado' ? [t(`Fechado em ${dateBr(c.closedAt)}${c.closedBy ? ` por ${c.closedBy}` : ''}, versão ${c.revision}`, 'muted')] : [t('PRÉVIA: ciclo ainda aberto, os valores podem mudar', 'muted')],
    [],
  ] as Cell[][];

  const T = c.totals;
  const kv = (label: string, cell: Cell): Cell[] => [t(label), cell];
  const resumo: Sheet = {
    name: 'Resumo', widths: [46, 26, 40, 12], logo: true,
    rows: [
      ...heading('Resumo do cálculo', 1),
      [t('Conta da concessionária', 'header'), t('', 'header')],
      kv('Valor', n(T.billAmount ?? null, 'money')),
      kv(`Consumo da conta (${cu})`, n(T.billVolume ?? null)),
      kv('Número', t(c.bill.number ?? '')),
      kv('Vencimento da conta', t(dayBr(c.bill.dueDate))),
      [],
      [t('Regra de cobrança', 'header'), t('', 'header')],
      kv('Modalidade', t(MODALITY[s.modality])),
      ...(s.modality === 'm3_medio'
        ? [kv('Conta dividida por', t(s.averageBase === 'conta' ? 'consumo da conta' : 'soma das unidades')), kv(`Preço médio por ${cu}`, n(T.averagePrice ?? null, 'price'))]
        : [kv('Tarifa', t(c.snapshot.tariff ? `${c.snapshot.tariff.name}, desde ${dayBr(c.snapshot.tariff.validFrom)}` : ''))]),
      ...(s.conversionFactor !== 1 ? [kv(`Conversão de ${mu} para ${cu}`, n(s.conversionFactor))] : []),
      kv('Diferença da conta', t(s.differenceMode === 'excedente' ? `dividida pelo consumo acima de ${num(s.excessFrom)} ${cu}` : DIFFERENCE[s.differenceMode])),
      [],
      [t('Resultado', 'header'), t('', 'header')],
      kv(`Consumo das unidades (${cu})`, n(T.unitsVolume ?? 0)),
      kv(`Consumo medido em áreas comuns (${cu})`, n(T.commonVolume ?? 0)),
      kv(`Consumo sem medidor individual (${cu})`, n(T.volumeDifference ?? null)),
      kv('Valor do consumo das unidades', n(T.consumptionAmount ?? 0, 'money')),
      kv('Diferença entre a conta e as unidades', n(T.difference ?? null, 'money')),
      kv('Diferença cobrada das unidades', n(T.differenceShared ?? 0, 'money')),
      kv('Diferença que fica com o condomínio', n(T.differenceKept ?? null, 'money')),
      kv(s.serviceFeeLabel || 'Taxas', n(T.fees ?? 0, 'money')),
      kv('Ajustes', n(T.adjustments ?? 0, 'money')),
      [t('Total cobrado das unidades', 'total'), n(T.charged ?? 0, 'totalMoney')],
    ],
  };

  const def = c.snapshot.tariff?.definition;
  if (def) {
    resumo.rows.push([], [t('Faixas da tarifa', 'header'), t(`Preço por ${cu}`, 'header'), t('Esgoto', 'header'), t('Unidades', 'header')]);
    const volumes = d.lines.filter((l) => !l.unit.common).map((l) => l.amounts.chargedVolume).filter((v): v is number => v !== null);
    let from = 0;
    for (const tier of def.tiers) {
      const range = tier.upTo === null ? (from ? `Acima de ${num(from)} ${cu}` : 'Todo o consumo') : `De ${num(from)} a ${num(tier.upTo)} ${cu}`;
      resumo.rows.push([t(tier.fixed ? `${range} (valor fixo)` : range), n(tier.price, 'price'), tier.sewagePrice != null ? n(tier.sewagePrice, 'price') : t(def.sewagePercent ? `${num(def.sewagePercent)}% da água` : ''), n(volumes.filter((v) => (v > from || from === 0) && (tier.upTo === null || v <= tier.upTo)).length)]);
      from = tier.upTo ?? from;
    }
    if (def.fixedFee) resumo.rows.push([t('Tarifa básica por unidade'), n(def.fixedFee, 'money'), t('')]);
  }

  // ---- valor por unidade
  const top = heading('Cálculo por unidade');
  const cols = ['Bloco', 'Unidade', 'Código', 'Responsável', `Consumo (${mu})`, ...(cu !== mu || s.rounding !== 'exato' ? [`Cobrado (${cu})`] : []), 'Valor do consumo', 'Diferença da conta', s.serviceFeeLabel || 'Taxa', 'Ajuste', 'Total', 'Origem do consumo'];
  const extra = cols.length === 12 ? 1 : 0;
  const first = top.length + 2;
  const charged = d.lines.filter((l) => !l.unit.common);
  const common = d.lines.filter((l) => l.unit.common);
  const last = first + charged.length - 1;
  const body = charged.map((l, i): Cell[] => {
    const r = first + i;
    const a = l.amounts;
    return [
      t(l.unit.block), t(l.unit.number), t(l.unit.externalCode), t(l.unit.responsibleName), n(l.consumption),
      ...(extra ? [n(a.chargedVolume)] : []),
      n(a.consumption, 'money'), n(a.difference, 'money'), n(a.fee, 'money'), n(a.adjustment, 'money'),
      { value: l.total, style: 'totalMoney', formula: `SUM(${colName(5 + extra)}${r}:${colName(8 + extra)}${r})` },
      t(isEstimated(l) ? [...new Set(l.meters.map((m) => SOURCE[m.source]))].join(' e ') : l.meters.length ? 'Leitura' : 'Sem medidor'),
    ];
  });
  const totalOf = (j: number, value: number, style: Cell['style']): Cell => (charged.length ? { value, style, formula: `SUM(${colName(j)}${first}:${colName(j)}${last})` } : { value, style });
  const add = (f: (l: (typeof charged)[number]) => number) => Math.round(charged.reduce((sum, l) => sum + f(l), 0) * 1000) / 1000;
  const calculo: Sheet = {
    name: 'Cálculo', widths: [12, 12, 14, 28, 15, ...(extra ? [14] : []), 17, 17, 15, 13, 16, 20], logo: true, landscape: true, freeze: first - 1,
    filter: `A${first - 1}:${colName(cols.length - 1)}${Math.max(last, first - 1)}`,
    rows: [
      ...top,
      cols.map((h) => t(h, 'header')),
      ...body,
      [
        t('Total', 'total'), t('', 'total'), t('', 'total'), t('', 'total'), totalOf(4, add((l) => l.consumption ?? 0), 'totalNumber'),
        ...(extra ? [totalOf(5, add((l) => l.amounts.chargedVolume ?? 0), 'totalNumber')] : []),
        totalOf(5 + extra, add((l) => l.amounts.consumption), 'totalMoney'), totalOf(6 + extra, add((l) => l.amounts.difference), 'totalMoney'), totalOf(7 + extra, add((l) => l.amounts.fee), 'totalMoney'),
        totalOf(8 + extra, add((l) => l.amounts.adjustment), 'totalMoney'), totalOf(9 + extra, add((l) => l.total), 'totalMoney'), t('', 'total'),
      ],
      ...(common.length ? [[], [t('Áreas comuns medidas (não cobradas)', 'muted')], ...common.map((l): Cell[] => [t(l.unit.block), t(l.unit.number), t(l.unit.externalCode), t(l.unit.responsibleName), n(l.consumption)])] : []),
    ],
  };

  // ---- leituras
  const topL = heading('Leituras dos medidores');
  const lh = ['Bloco', 'Unidade', 'Medidor', 'Leitura inicial', 'Data inicial', 'Leitura final', 'Data final', `Consumo (${mu})`, 'Origem', 'Observações'];
  const reads = d.lines.flatMap((l) =>
    l.meters.map((m): Cell[] => {
      const o = l.overrides[m.meterId];
      return [
        t(l.unit.block), t(l.unit.number), t(m.code), n(m.initial), t(m.initialAt ? dateBr(m.initialAt) : ''), n(m.final), t(m.finalAt ? dateBr(m.finalAt) : m.closing?.estimated ? 'estimada' : ''), n(m.consumption), t(SOURCE[m.source]),
        t([...swapNote(m), o ? `${o.reason}${o.by ? ` (${o.by}, ${dateBr(o.at)})` : ''}` : ''].filter(Boolean).join('; ')),
      ];
    }),
  );
  const leituras: Sheet = {
    name: 'Leituras', widths: [12, 12, 20, 15, 13, 15, 13, 15, 18, 46], logo: true, landscape: true, freeze: topL.length + 1,
    filter: `A${topL.length + 1}:${colName(lh.length - 1)}${topL.length + 1 + reads.length}`,
    rows: [...topL, lh.map((h) => t(h, 'header')), ...reads],
  };
  // Observação da conta por último, que pode ser longa.
  if (c.bill.notes) resumo.rows.push([], [t(`Observações: ${c.bill.notes}`, 'muted')]);
  if (T.difference != null && T.difference < 0 && !s.shareCredit) resumo.rows.push([], [t(`As unidades somam ${brl(-T.difference)} a mais que a conta; o valor fica com o condomínio.`, 'muted')]);
  return buildXlsx([resumo, calculo, leituras], { primary: brand.primaryColor, ink: inkOn(brand.primaryColor), logo });
}
