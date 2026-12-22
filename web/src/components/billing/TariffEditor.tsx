import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api';
import { BillingTariff, BillingUtility, dayLabel, TariffDefinition, TariffTier } from '../../lib/billing';
import { inputDate } from '../../lib/format';
import type { Condominium } from '../../lib/types';
import { Field, Modal, useToast } from '../ui';
import { NumberInput } from './NumberInput';

const blank: TariffDefinition = { mode: 'progressiva', tiers: [{ upTo: null, price: 0 }], sewagePercent: null, fixedFee: null };
type Sewage = 'none' | 'percent' | 'tier';
const sewageOf = (d: TariffDefinition): Sewage => (d.tiers.some((t) => t.sewagePrice != null) ? 'tier' : d.sewagePercent ? 'percent' : 'none');

/** Tabela de preços com as versões por data: reajuste cria versão nova e não mexe nos ciclos antigos. */
export function TariffEditor({ condo, utility, kind, unit, tariff, onClose, onSaved }: { condo: Condominium; utility: BillingUtility; kind: BillingTariff['kind']; unit: string; tariff?: BillingTariff; onClose: () => void; onSaved: (t: BillingTariff) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState(tariff?.name ?? '');
  const [shared, setShared] = useState(tariff ? !tariff.condominiumId : kind === 'concessionaria');
  const [versions, setVersions] = useState(tariff?.versions ?? [{ validFrom: `${new Date().getFullYear()}-01-01`, definition: blank }]);
  const [at, setAt] = useState(versions.length - 1);
  const v = versions[at];
  const d = v.definition;
  const [sewage, setSewage] = useState<Sewage>(sewageOf(d));
  const setDef = (patch: Partial<TariffDefinition>) => setVersions((list) => list.map((x, i) => (i === at ? { ...x, definition: { ...x.definition, ...patch } } : x)));
  const setTier = (i: number, patch: Partial<TariffTier>) => setDef({ tiers: d.tiers.map((t, j) => (j === i ? { ...t, ...patch } : t)) });
  const select = (i: number, list = versions) => {
    setAt(i);
    setSewage(sewageOf(list[i].definition));
  };

  const save = useMutation({
    mutationFn: () => {
      const body = { condominiumId: shared ? null : condo.id, name: name.trim(), utility, kind, versions };
      return tariff ? api.put<BillingTariff>(`/admin/billing/tariffs/${tariff.id}`, body) : api.post<BillingTariff>('/admin/billing/tariffs', body);
    },
    onSuccess: (t) => {
      for (const k of ['billing-setup', 'billing-cycles', 'billing-cycle']) void qc.invalidateQueries({ queryKey: [k] });
      toast('Tarifa salva');
      onSaved(t);
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const ok = (n: number | null | undefined, required = false) => (n === null || n === undefined ? !required : !Number.isNaN(n) && n >= 0);
  const valid = name.trim().length > 1 && versions.every((x) => x.validFrom && ok(x.definition.fixedFee) && ok(x.definition.sewagePercent) && x.definition.tiers.every((t, i, all) => ok(t.price, true) && ok(t.sewagePrice) && ok(t.upTo, i < all.length - 1)));

  return (
    <Modal
      title={tariff ? 'Editar tarifa' : 'Nova tarifa'}
      open
      wide="xl"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            Salvar tarifa
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <Field label="Nome">
          <input className="input" maxLength={120} placeholder={kind === 'propria' ? 'Ex.: Tarifa do condomínio' : 'Ex.: Concessionária, residencial'} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        <Field label="Disponível para">
          <select className="input" disabled={!!tariff} value={shared ? 'all' : 'condo'} onChange={(e) => setShared(e.target.value === 'all')}>
            <option value="all">Todos os condomínios da empresa</option>
            <option value="condo">Só {condo.name}</option>
          </select>
        </Field>
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-3 rounded-lg bg-surface-2 p-3">
        {versions.length > 1 && (
          <label>
            <span className="label">Tabela</span>
            <select className="input" value={at} onChange={(e) => select(Number(e.target.value))}>
              {versions.map((x, i) => (
                <option key={i} value={i}>
                  Desde {dayLabel(x.validFrom)}
                </option>
              ))}
            </select>
          </label>
        )}
        <label>
          <span className="label">Vale a partir de</span>
          <input className="input" type="date" value={v.validFrom} onChange={(e) => setVersions((l) => l.map((x, i) => (i === at ? { ...x, validFrom: e.target.value } : x)))} />
        </label>
        <button
          className="btn"
          onClick={() => {
            const list = [...versions, { validFrom: inputDate(new Date()), definition: structuredClone(d) }];
            setVersions(list);
            select(list.length - 1, list);
          }}
        >
          <Plus size={15} /> Reajuste (nova data)
        </button>
        {versions.length > 1 && (
          <button
            className="btn"
            onClick={() => {
              const list = versions.filter((_, i) => i !== at);
              setVersions(list);
              select(list.length - 1, list);
            }}
          >
            <Trash2 size={15} /> Excluir esta tabela
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
        <Field label="Como as faixas funcionam">
          <select className="input" value={d.mode} onChange={(e) => setDef({ mode: e.target.value as TariffDefinition['mode'] })}>
            <option value="progressiva">Progressiva: cada faixa cobra a sua parte</option>
            <option value="unica">Preço da faixa atingida vale para tudo</option>
          </select>
        </Field>
        <Field label="Esgoto">
          <select
            className="input"
            value={sewage}
            onChange={(e) => {
              const s = e.target.value as Sewage;
              setSewage(s);
              setDef({ sewagePercent: s === 'percent' ? (d.sewagePercent ?? 100) : null, tiers: d.tiers.map((t) => ({ ...t, sewagePrice: s === 'tier' ? (t.sewagePrice ?? t.price) : null })) });
            }}
          >
            <option value="none">Não cobrar</option>
            <option value="percent">Percentual do valor</option>
            <option value="tier">Preço próprio por faixa</option>
          </select>
        </Field>
        {sewage === 'percent' && (
          <Field label="Esgoto (% do valor)">
            <NumberInput value={d.sewagePercent} onChange={(n) => setDef({ sewagePercent: n })} />
          </Field>
        )}
        <Field label="Tarifa básica por unidade (R$)" hint="Cobrada sempre, além do consumo.">
          <NumberInput value={d.fixedFee} onChange={(n) => setDef({ fixedFee: n })} placeholder="0,00" />
        </Field>
      </div>

      <div className="overflow-x-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Faixa</th>
              <th>Até ({unit})</th>
              <th>Preço (R$)</th>
              {sewage === 'tier' && <th>Esgoto (R$)</th>}
              <th>Cobrança</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {d.tiers.map((t, i) => {
              const last = i === d.tiers.length - 1;
              return (
                <tr key={i}>
                  <td>{i + 1}</td>
                  <td>{last ? <span className="text-ink-3">sem limite</span> : <NumberInput className="w-28" aria-label={`Limite da faixa ${i + 1}`} value={t.upTo} onChange={(n) => setTier(i, { upTo: n })} />}</td>
                  <td>
                    <NumberInput className="w-28" aria-label={`Preço da faixa ${i + 1}`} value={t.price} onChange={(n) => setTier(i, { price: n ?? NaN })} />
                  </td>
                  {sewage === 'tier' && (
                    <td>
                      <NumberInput className="w-28" aria-label={`Esgoto da faixa ${i + 1}`} value={t.sewagePrice} onChange={(n) => setTier(i, { sewagePrice: n })} />
                    </td>
                  )}
                  <td>
                    <select className="input w-44" aria-label={`Cobrança da faixa ${i + 1}`} disabled={last && d.tiers.length > 1} value={t.fixed ? 'fixed' : 'unit'} onChange={(e) => setTier(i, { fixed: e.target.value === 'fixed' })}>
                      <option value="unit">por {unit}</option>
                      <option value="fixed">valor fixo (mínimo)</option>
                    </select>
                  </td>
                  <td>
                    {d.tiers.length > 1 && (
                      <button
                        className="btn btn-ghost p-1.5"
                        aria-label={`Excluir faixa ${i + 1}`}
                        onClick={() => {
                          const tiers = d.tiers.filter((_, j) => j !== i);
                          tiers[tiers.length - 1] = { ...tiers[tiers.length - 1], upTo: null, fixed: false };
                          setDef({ tiers });
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button
        className="btn mt-3"
        onClick={() => {
          const last = d.tiers[d.tiers.length - 1];
          const before = d.tiers[d.tiers.length - 2]?.upTo ?? 0;
          setDef({ tiers: [...d.tiers.slice(0, -1), { ...last, upTo: before + 10 }, { ...last, upTo: null, fixed: false }] });
        }}
      >
        <Plus size={15} /> Adicionar faixa
      </button>
    </Modal>
  );
}
