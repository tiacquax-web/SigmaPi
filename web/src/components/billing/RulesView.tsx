import { useMutation, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api';
import { BillingSettings, BillingSetup, BillingTariff, dayLabel, Modality, modalityHelp, modalityLabel, UtilitySetup } from '../../lib/billing';
import { utilityLabel } from '../../lib/format';
import type { Condominium } from '../../lib/types';
import { Card, Field, Segmented, Toggle, useToast } from '../ui';
import { NumberInput } from './NumberInput';
import { TariffEditor } from './TariffEditor';

/** Regras de cobrança do condomínio, uma por tipo de medição. */
export function RulesView({ condo, setup }: { condo: Condominium; setup: BillingSetup }) {
  const available = setup.utilities.filter((u) => u.hasMeters || u.configured);
  const list = available.length ? available : setup.utilities;
  const [utility, setUtility] = useState(list[0].utility);
  const current = setup.utilities.find((u) => u.utility === utility)!;
  return (
    <div className="space-y-4">
      {list.length > 1 && <Segmented value={utility} onChange={setUtility} options={list.map((u) => ({ value: u.utility, label: utilityLabel[u.utility] }))} />}
      <UtilityRules key={utility} condo={condo} u={current} tariffs={setup.tariffs.filter((t) => t.utility === utility)} />
    </div>
  );
}

function UtilityRules({ condo, u, tariffs }: { condo: Condominium; u: UtilitySetup; tariffs: BillingTariff[] }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [s, setS] = useState<BillingSettings>(u.settings);
  const [tariffId, setTariffId] = useState(u.tariffId);
  const [editing, setEditing] = useState<BillingTariff | 'new' | null>(null);
  const [more, setMore] = useState(false);
  const set = (patch: Partial<BillingSettings>) => setS((x) => ({ ...x, ...patch }));
  const kind = s.modality === 'propria' ? 'propria' : 'concessionaria';
  const options = tariffs.filter((t) => t.kind === kind);
  const tariff = options.find((t) => t.id === tariffId);
  const invalidate = () => {
    for (const k of ['billing-setup', 'billing-cycles', 'billing-cycle']) void qc.invalidateQueries({ queryKey: [k] });
  };
  const save = useMutation({
    mutationFn: () => api.put(`/admin/condominiums/${condo.id}/billing/config/${u.utility}`, { tariffId: s.modality === 'm3_medio' ? null : tariffId, settings: s }),
    onSuccess: () => {
      invalidate();
      toast('Regras salvas. Ciclos abertos foram recalculados.');
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del(`/admin/billing/tariffs/${id}`),
    onSuccess: () => {
      setTariffId(null);
      invalidate();
      toast('Tarifa excluída');
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const bad = (v: number) => v === null || Number.isNaN(v) || v < 0;
  const invalid = [s.serviceFee, s.conversionFactor, s.toleranceDays, s.averageCycles, s.excessFrom].some(bad) || s.conversionFactor === 0 || s.averageCycles < 1 || (s.modality !== 'm3_medio' && !tariff);

  return (
    <>
      <Card title="Modalidade de cobrança">
        <div className="grid gap-3 md:grid-cols-3" role="radiogroup" aria-label="Modalidade de cobrança">
          {(Object.keys(modalityLabel) as Modality[]).map((m) => (
            <button key={m} role="radio" aria-checked={s.modality === m} className={clsx('rounded-lg border p-3 text-left text-sm transition', s.modality === m ? 'border-accent bg-accent-soft' : 'border-line hover:bg-surface-2')} onClick={() => set({ modality: m })}>
              <div className="font-medium">{modalityLabel[m]}</div>
              <div className="mt-1 text-xs text-ink-2">{modalityHelp[m]}</div>
            </button>
          ))}
        </div>
        <div className="mt-5 grid grid-cols-1 gap-x-4 md:grid-cols-2">
          {s.modality === 'm3_medio' ? (
            <Field label="Dividir o valor da conta por" hint={s.averageBase === 'conta' ? 'O que as unidades não consumiram vira diferença (área comum e perdas).' : 'As unidades pagam a conta inteira, com a área comum embutida no preço.'}>
              <select className="input" value={s.averageBase} onChange={(e) => set({ averageBase: e.target.value as BillingSettings['averageBase'] })}>
                <option value="conta">Consumo que veio na conta</option>
                <option value="unidades">Soma do consumo das unidades</option>
              </select>
            </Field>
          ) : (
            <div className="mb-4">
              <span className="label">{kind === 'propria' ? 'Tarifa própria' : 'Tabela da concessionária'}</span>
              <div className="flex gap-2">
                <select className="input" aria-label="Tarifa" value={tariff?.id ?? ''} onChange={(e) => setTariffId(e.target.value || null)}>
                  <option value="">Escolha…</option>
                  {options.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} (desde {dayLabel(t.versions[t.versions.length - 1]?.validFrom)})
                    </option>
                  ))}
                </select>
                {tariff && (
                  <>
                    <button className="btn" aria-label="Editar tarifa" title="Editar tarifa" onClick={() => setEditing(tariff)}>
                      <Pencil size={15} />
                    </button>
                    <button className="btn" aria-label="Excluir tarifa" title="Excluir tarifa" disabled={tariff.id === u.tariffId || remove.isPending} onClick={() => remove.mutate(tariff.id)}>
                      <Trash2 size={15} />
                    </button>
                  </>
                )}
                <button className="btn" onClick={() => setEditing('new')}>
                  <Plus size={15} /> Nova
                </button>
              </div>
            </div>
          )}
          <Field label="Diferença entre a conta e as unidades" hint="Normalmente é a água da área comum e as perdas.">
            <select className="input" value={s.differenceMode} onChange={(e) => set({ differenceMode: e.target.value as BillingSettings['differenceMode'] })}>
              <option value="condominio">Fica com o condomínio</option>
              <option value="igual">Dividir igualmente entre as unidades</option>
              <option value="consumo">Dividir pelo consumo de cada uma</option>
              <option value="excedente">Dividir só por quem passou do mínimo</option>
              <option value="fracao">Dividir pela fração ideal</option>
            </select>
          </Field>
          {s.differenceMode === 'excedente' && (
            <Field label={`Mínimo que não entra na divisão (${s.chargedUnit})`} hint="Ex.: 10. Quem consumiu 14 participa com 4.">
              <NumberInput value={s.excessFrom} onChange={(v) => set({ excessFrom: v ?? NaN })} />
            </Field>
          )}
          <Field label="Taxa por unidade (R$)" hint="Opcional: leitura, gestão ou manutenção.">
            <NumberInput value={s.serviceFee} onChange={(v) => set({ serviceFee: v ?? 0 })} />
          </Field>
          {s.serviceFee > 0 && (
            <Field label="Nome da taxa na filipeta">
              <input className="input" maxLength={60} value={s.serviceFeeLabel} onChange={(e) => set({ serviceFeeLabel: e.target.value })} />
            </Field>
          )}
        </div>
        {s.differenceMode !== 'condominio' && <Check on={s.shareCredit} onChange={(v) => set({ shareCredit: v })} title="Devolver às unidades quando elas somarem mais que a conta" help="Desligado, o valor a mais fica com o condomínio." />}
        <Check on={s.includeWithoutMeter} onChange={(v) => set({ includeWithoutMeter: v })} title="Incluir unidades sem medidor" help="Entram na divisão da diferença e pagam mínimo e taxa." />

        <button className="mt-2 text-sm text-accent hover:underline" aria-expanded={more} onClick={() => setMore(!more)}>
          {more ? 'Ocultar arredondamento, conversão e média' : 'Arredondamento, conversão e média'}
        </button>
        {more && (
          <div className="mt-4 grid grid-cols-1 gap-x-4 md:grid-cols-3">
            <Field label="Consumo usado no cálculo">
              <select className="input" value={s.rounding} onChange={(e) => set({ rounding: e.target.value as BillingSettings['rounding'] })}>
                <option value="exato">Exato, com 3 casas</option>
                <option value="inteiro">Arredondado para inteiro</option>
                <option value="truncado">Só a parte inteira</option>
              </select>
            </Field>
            <Field label="Unidade cobrada" hint="Ex.: m³, kWh ou kg.">
              <input className="input" maxLength={10} value={s.chargedUnit} onChange={(e) => set({ chargedUnit: e.target.value })} />
            </Field>
            <Field label="Multiplicar o consumo por" hint="Para gás medido em m³ e cobrado em kg. Use 1 para não converter.">
              <NumberInput value={s.conversionFactor} onChange={(v) => set({ conversionFactor: v ?? NaN })} />
            </Field>
            <Field label="Tolerância da última leitura (dias)" hint="Medidor parado há mais tempo que isso precisa de conferência.">
              <input className="input" type="number" min={0} max={31} value={s.toleranceDays} onChange={(e) => set({ toleranceDays: Math.round(Number(e.target.value)) })} />
            </Field>
            <Field label="Fechamentos usados na média">
              <input className="input" type="number" min={1} max={24} value={s.averageCycles} onChange={(e) => set({ averageCycles: Math.round(Number(e.target.value)) })} />
            </Field>
          </div>
        )}
        <div className="mt-4 flex items-center justify-end gap-3">
          {s.modality !== 'm3_medio' && !tariff && <span className="text-xs text-ink-3">Escolha ou crie a tarifa para salvar.</span>}
          <button className="btn btn-primary" disabled={invalid || save.isPending} onClick={() => save.mutate()}>
            Salvar regras
          </button>
        </div>
      </Card>
      {editing && (
        <TariffEditor
          condo={condo}
          utility={u.utility}
          kind={kind}
          unit={s.chargedUnit}
          tariff={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)}
          onSaved={(t) => {
            setTariffId(t.id);
            setEditing(null);
          }}
        />
      )}
    </>
  );
}

export function Check({ on, onChange, title, help }: { on: boolean; onChange: (v: boolean) => void; title: string; help?: string }) {
  return (
    <div className="mb-3 flex items-start justify-between gap-4">
      <div>
        <div className="text-sm">{title}</div>
        {help && <div className="text-xs text-ink-3">{help}</div>}
      </div>
      <Toggle checked={on} onChange={onChange} />
    </div>
  );
}
