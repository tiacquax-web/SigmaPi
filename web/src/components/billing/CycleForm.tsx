import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api';
import { BillingCycleDetail, BillingSetup, BillingUtility } from '../../lib/billing';
import { inputDate, utilityLabel } from '../../lib/format';
import type { Condominium } from '../../lib/types';
import { Field, Modal, useToast } from '../ui';
import { NumberInput } from './NumberInput';

const localMidnight = (d: string, plusDays = 0) => {
  const [y, m, day] = d.split('-').map(Number);
  return new Date(y, m - 1, day + plusDays);
};

/** Cria um fechamento ou corrige a conta e o período de um que está aberto. */
export function CycleForm({ condo, setup, cycle, onClose, onSaved }: { condo: Condominium; setup?: BillingSetup; cycle?: BillingCycleDetail; onClose: () => void; onSaved: (id: string) => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const options = setup?.utilities.filter((u) => u.configured) ?? [];
  const initial = (u: BillingUtility | undefined) => {
    const s = cycle ?? (u && setup?.next[u]);
    return s ? { reference: s.reference, from: inputDate(new Date(s.from)), to: inputDate(new Date(Date.parse(s.to) - 1)) } : { reference: '', from: '', to: '' };
  };
  const [utility, setUtility] = useState<BillingUtility>(cycle?.utility ?? options[0]?.utility ?? 'water');
  const [f, setF] = useState({
    ...initial(utility),
    dueDate: cycle?.dueDate ?? '',
    total: cycle?.bill.total ?? null,
    volume: cycle?.bill.volume ?? null,
    nextReading: cycle?.bill.nextReading ?? '',
    number: cycle?.bill.number ?? '',
    notes: cycle?.bill.notes ?? '',
  });
  const set = <K extends keyof typeof f>(k: K, v: (typeof f)[K]) => setF((x) => ({ ...x, [k]: v }));
  const settings = cycle?.snapshot.settings ?? options.find((o) => o.utility === utility)?.settings;
  const unit = settings?.chargedUnit ?? 'm³';
  const average = settings?.modality === 'm3_medio';

  const save = useMutation({
    mutationFn: () => {
      const body = {
        reference: f.reference,
        from: localMidnight(f.from).toISOString(),
        to: localMidnight(f.to, 1).toISOString(),
        dueDate: f.dueDate || null,
        bill: { total: f.total, volume: f.volume, number: f.number || null, nextReading: f.nextReading || null, notes: f.notes || null },
      };
      return cycle ? api.patch<BillingCycleDetail>(`/admin/billing/cycles/${cycle.id}`, body) : api.post<BillingCycleDetail>(`/admin/condominiums/${condo.id}/billing/cycles`, { ...body, utility });
    },
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['billing-cycles', condo.id] });
      void qc.invalidateQueries({ queryKey: ['billing-setup', condo.id] });
      void qc.invalidateQueries({ queryKey: ['billing-cycle', r.id] });
      toast(cycle ? 'Fechamento recalculado' : 'Fechamento criado');
      onSaved(r.id);
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const valid = f.reference && f.from && f.to && f.to >= f.from && !Number.isNaN(f.total) && !Number.isNaN(f.volume);

  return (
    <Modal
      title={cycle ? 'Conta e período' : 'Novo fechamento'}
      open
      wide
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? 'Calculando…' : cycle ? 'Salvar e recalcular' : 'Criar e calcular'}
          </button>
        </>
      }
    >
      {!cycle && options.length > 1 && (
        <Field label="Tipo de medição">
          <select
            className="input"
            value={utility}
            onChange={(e) => {
              const u = e.target.value as BillingUtility;
              setUtility(u);
              setF((x) => ({ ...x, ...initial(u) }));
            }}
          >
            {options.map((o) => (
              <option key={o.utility} value={o.utility}>
                {utilityLabel[o.utility]}
              </option>
            ))}
          </select>
        </Field>
      )}
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <Field label="Referência">
          <input className="input" type="month" value={f.reference} onChange={(e) => set('reference', e.target.value)} />
        </Field>
        <Field label="Vencimento para as unidades">
          <input className="input" type="date" value={f.dueDate} onChange={(e) => set('dueDate', e.target.value)} />
        </Field>
        <Field label="Leituras de">
          <input className="input" type="date" value={f.from} onChange={(e) => set('from', e.target.value)} />
        </Field>
        <Field label="Até o fim do dia" hint="Use as datas de leitura da conta da concessionária.">
          <input className="input" type="date" value={f.to} min={f.from} onChange={(e) => set('to', e.target.value)} />
        </Field>
        <Field label="Valor da conta da concessionária (R$)" hint={average ? 'Necessário para o m³ médio.' : 'Opcional: mostra a diferença entre a conta e as unidades.'}>
          <NumberInput value={f.total} onChange={(v) => set('total', v)} placeholder="0,00" />
        </Field>
        <Field label={`Consumo que veio na conta (${unit})`} hint={average && settings?.averageBase === 'conta' ? 'Necessário: a conta é dividida por ele.' : 'Opcional: mostra o consumo sem medidor individual.'}>
          <NumberInput value={f.volume} onChange={(v) => set('volume', v)} placeholder="0" />
        </Field>
        <Field label="Próxima leitura prevista" hint="Opcional, sai impressa na filipeta.">
          <input className="input" type="date" value={f.nextReading} onChange={(e) => set('nextReading', e.target.value)} />
        </Field>
        <Field label="Número da conta">
          <input className="input" maxLength={60} value={f.number} onChange={(e) => set('number', e.target.value)} />
        </Field>
        <Field label="Observações">
          <input className="input" maxLength={1000} value={f.notes} onChange={(e) => set('notes', e.target.value)} />
        </Field>
      </div>
    </Modal>
  );
}
