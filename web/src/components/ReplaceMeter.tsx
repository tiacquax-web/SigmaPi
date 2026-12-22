import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { api } from '../lib/api';
import { dateTime, num } from '../lib/format';
import { parseReadingValue } from '../lib/manualReadings';
import { useDevices, useMeters } from '../lib/queries';
import type { Meter, MeterReplacement, MeterSwap } from '../lib/types';
import { Field, Modal, useToast } from './ui';

const unitOf = (u: string) => (u === 'm3' ? 'm³' : u);

function nowLocal(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Aviso de troca dentro do período, com as leituras de retirada e de instalação. */
export function SwapNote({ swaps, unit }: { swaps?: MeterSwap[]; unit: string }) {
  if (!swaps?.length) return null;
  return (
    <div className="mb-4 rounded-lg bg-accent-soft px-3 py-2 text-sm text-ink-2">
      {swaps.map((s) => (
        <div key={s.data}>
          Medidor trocado em {dateTime(s.data)}: {s.medidor_retirado} saiu com {s.leitura_retirada === null ? 'leitura desconhecida' : `${num(s.leitura_retirada, 3)} ${unitOf(unit)}`} e{' '}
          {s.medidor_instalado} entrou com {num(s.leitura_instalacao, 3)} {unitOf(unit)}. O consumo soma os dois.
        </div>
      ))}
    </div>
  );
}

/**
 * Registra a troca do aparelho sem criar outro medidor: a unidade, o histórico e os ajustes
 * continuam, e o consumo do ciclo soma o que passou pelo antigo e pelo novo.
 */
export function ReplaceMeterModal({ meter, onClose }: { meter: Pick<Meter, 'id' | 'code' | 'deviceId' | 'multiplier' | 'unit'>; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data: devices } = useDevices();
  const { data: meters } = useMeters();
  const history = useQuery({ queryKey: ['meter-replacements', meter.id], queryFn: () => api.get<MeterReplacement[]>(`/admin/meters/${meter.id}/replacements`) });
  const [f, setF] = useState({ replacedAt: nowLocal(), code: '', deviceId: meter.deviceId ?? '', multiplier: String(meter.multiplier ?? 1).replace('.', ','), oldFinal: '', newInitial: '', reason: '' });
  const set = (k: keyof typeof f) => (v: string) => setF((s) => ({ ...s, [k]: v }));

  const taken = new Set((meters ?? []).filter((m) => m.id !== meter.id && m.deviceId).map((m) => m.deviceId!));
  const free = (devices ?? []).filter((d) => !taken.has(d.id) && d.kind !== 'reservoir').sort((a, b) => a.name.localeCompare(b.name, 'pt-BR', { numeric: true }));
  const oldFinal = parseReadingValue(f.oldFinal);
  const newInitial = parseReadingValue(f.newInitial);
  const multiplier = parseReadingValue(f.multiplier);
  const at = new Date(f.replacedAt);
  const valid = !!f.deviceId && newInitial !== null && !Number.isNaN(newInitial) && !Number.isNaN(oldFinal) && !!multiplier && !Number.isNaN(at.getTime());

  const refresh = () => void qc.invalidateQueries();
  const save = useMutation({
    mutationFn: () =>
      api.post<{ warnings: string[] }>(`/admin/meters/${meter.id}/replacements`, {
        replacedAt: at.toISOString(),
        code: f.code.trim() || undefined,
        deviceId: f.deviceId,
        multiplier: multiplier ?? undefined,
        oldFinalReading: oldFinal ?? undefined,
        newInitialReading: newInitial,
        reason: f.reason.trim() || undefined,
      }),
    onSuccess: (r) => {
      refresh();
      toast(r.warnings.length ? `Troca registrada. ${r.warnings.join(' ')}` : 'Troca registrada', r.warnings.length ? 'error' : undefined);
      onClose();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const undo = useMutation({
    mutationFn: (id: string) => api.del(`/admin/meters/${meter.id}/replacements/${id}`),
    onSuccess: () => {
      refresh();
      toast('Troca desfeita');
      onClose();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const past = [...(history.data ?? [])].reverse();
  const unit = unitOf(meter.unit);

  return (
    <Modal
      title={`Trocar medidor ${meter.code}`}
      open
      wide
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!valid || save.isPending} onClick={() => save.mutate()}>
            Registrar troca
          </button>
        </>
      }
    >
      <p className="mb-4 text-sm text-ink-2">A unidade continua com o mesmo histórico, e o consumo do período soma o medidor antigo e o novo.</p>
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <Field label="Data e hora da troca">
          <input type="datetime-local" className="input" value={f.replacedAt} max={nowLocal()} onChange={(e) => set('replacedAt')(e.target.value)} />
        </Field>
        <Field label="Motivo (opcional)">
          <input className="input" value={f.reason} maxLength={300} onChange={(e) => set('reason')(e.target.value)} placeholder="Medidor travado" />
        </Field>
        <Field label={`Leitura do medidor retirado (${unit})`} hint="Em branco, vale a última leitura recebida antes da troca.">
          <input className="input" inputMode="decimal" value={f.oldFinal} onChange={(e) => set('oldFinal')(e.target.value)} placeholder="Última recebida" />
        </Field>
        <Field label={`Leitura do medidor novo na instalação (${unit})`} hint="O que o visor marcava ao instalar. Se veio zerado, 0.">
          <input className="input" inputMode="decimal" value={f.newInitial} onChange={(e) => set('newInitial')(e.target.value)} placeholder="0" />
        </Field>
        <Field label="Código / nº de série novo" hint="Em branco, mantém o código atual.">
          <input className="input" value={f.code} maxLength={100} onChange={(e) => set('code')(e.target.value)} placeholder={meter.code} />
        </Field>
        <Field label="Multiplicador do medidor novo">
          <input className="input" inputMode="decimal" value={f.multiplier} onChange={(e) => set('multiplier')(e.target.value)} />
        </Field>
      </div>
      <Field label="Dispositivo de telemetria do medidor novo" hint="Deixe o atual se o rádio foi reaproveitado. Dispositivos ligados a outros medidores não aparecem.">
        <select className="input" value={f.deviceId} onChange={(e) => set('deviceId')(e.target.value)}>
          <option value="">Escolha o dispositivo</option>
          {free.map((d) => (
            <option key={d.id} value={d.id}>
              {d.name === d.externalId ? d.name : `${d.name} · ${d.externalId}`}
              {d.id === meter.deviceId ? ' (atual)' : ''}
            </option>
          ))}
        </select>
      </Field>
      {past.length > 0 && (
        <>
          <div className="mb-2 text-sm font-medium">Trocas anteriores</div>
          <div className="space-y-2">
            {past.map((r, i) => (
              <div key={r.id} className="flex items-center justify-between gap-3 rounded-lg bg-surface-2 px-3 py-2 text-sm">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {r.oldCode} ({num(r.oldFinalReading, 3)}) <ArrowRight size={13} className="text-ink-3" /> {r.newCode} ({num(r.newInitialReading, 3)})
                  </div>
                  <div className="text-xs text-ink-3">{[dateTime(r.replacedAt), r.reason, r.createdBy && `por ${r.createdBy}`].filter(Boolean).join(' · ')}</div>
                </div>
                {i === 0 && (
                  <button className="btn h-8 shrink-0 px-2.5 text-xs" disabled={undo.isPending} onClick={() => confirm('Desfazer esta troca? O medidor volta ao aparelho anterior.') && undo.mutate(r.id)}>
                    <Undo2 size={13} /> Desfazer
                  </button>
                )}
              </div>
            ))}
          </div>
        </>
      )}
    </Modal>
  );
}
