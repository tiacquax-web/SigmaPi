import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Trash2, TrendingDown, TrendingUp, Waves } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { DevicePicker } from '../components/DevicePicker';
import { Tank } from '../components/Tank';
import { Empty, Field, Modal, PageHeader, Segmented, Spinner, Toggle, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, hours, liters, num, pct } from '../lib/format';
import { useReservoirs } from '../lib/queries';
import type { Reservoir, ReservoirForecast } from '../lib/types';

export function ReservoirsPage() {
  const { data, isLoading } = useReservoirs();
  const { data: fc } = useQuery({ queryKey: ['forecast'], queryFn: () => api.get<ReservoirForecast[]>('/admin/insights/reservoir-forecast'), refetchInterval: 60_000 });
  const { can } = useAuth();
  const [editing, setEditing] = useState<Partial<Reservoir> | null>(null);
  const [filter, setFilter] = useState<'all' | 'low' | 'falling'>('all');
  const fcBy = new Map((fc ?? []).map((f) => [f.reservoirId, f]));

  const list = (data ?? []).filter((r) => filter === 'all' || (filter === 'low' ? r.state?.status === 'low' : fcBy.get(r.id)?.status === 'esvaziando'));
  const totalCap = (data ?? []).reduce((s, r) => s + r.capacityLiters, 0);
  const totalVol = (data ?? []).reduce((s, r) => s + (r.state?.volumeLiters ?? 0), 0);

  return (
    <>
      <PageHeader
        title="Reservatórios"
        subtitle={data ? `${liters(totalVol)} armazenados de ${liters(totalCap)} de capacidade (${pct(totalCap ? (totalVol / totalCap) * 100 : null)})` : undefined}
        actions={
          <>
            <Segmented
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'Todos' },
                { value: 'low', label: 'Abaixo do mínimo' },
                { value: 'falling', label: 'Esvaziando' },
              ]}
            />
            {can('admin') && (
              <button className="btn btn-primary" onClick={() => setEditing({})}>
                <Plus size={15} /> Novo reservatório
              </button>
            )}
          </>
        }
      />
      {isLoading ? (
        <Spinner />
      ) : !list.length ? (
        <div className="card">
          <Empty icon={<Waves size={28} />} title={data?.length ? 'Nenhum reservatório neste filtro' : 'Nenhum reservatório cadastrado'}>
            Cadastre caixas d'água, cisternas e tanques e associe o sensor de nível.
          </Empty>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {list.map((r) => {
            const f = fcBy.get(r.id);
            const low = r.state?.status === 'low';
            return (
              <div key={r.id} className={`card p-5 ${low ? 'border-critical/50' : ''}`}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <Link to={r.deviceId ? `/dispositivos/${r.deviceId}` : '#'} className="block truncate font-semibold hover:underline">
                      {r.name}
                    </Link>
                    <div className="text-xs text-ink-3">{r.groupName ?? 'Sem grupo'}</div>
                  </div>
                  {can('admin') && (
                    <button className="btn btn-ghost p-1.5" onClick={() => setEditing(r)} title="Editar">
                      <Pencil size={14} />
                    </button>
                  )}
                </div>
                <div className="mt-4 flex items-center gap-5">
                  <Tank level={r.state?.levelPercent ?? null} min={r.minLevelPercent} max={r.maxLevelPercent} />
                  <div className="flex-1 space-y-2.5">
                    <div>
                      <div className={`tabular text-3xl font-semibold ${low ? 'text-critical' : ''}`}>{pct(r.state?.levelPercent, 1)}</div>
                      <div className="text-xs text-ink-2">
                        {liters(r.state?.volumeLiters)} de {liters(r.capacityLiters)}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 text-xs">
                      {f?.status === 'esvaziando' ? <TrendingDown size={14} className="text-serious" /> : f?.status === 'enchendo' ? <TrendingUp size={14} className="text-good" /> : null}
                      <span className="text-ink-2">
                        {f?.status === 'esvaziando'
                          ? `Esvaziando ${num(Math.abs(f.trendPercentPerHour ?? 0), 1)}%/h`
                          : f?.status === 'enchendo'
                            ? `Enchendo ${num(f.trendPercentPerHour ?? 0, 1)}%/h`
                            : f?.status === 'sem_dados'
                              ? 'Sem dados recentes'
                              : 'Estável'}
                      </span>
                    </div>
                    {f?.hoursToMinimum !== null && f?.hoursToMinimum !== undefined && (
                      <div className="rounded-lg bg-serious/10 px-2.5 py-1.5 text-xs text-serious">Atinge o mínimo ({r.minLevelPercent}%) em {hours(f.hoursToMinimum)}</div>
                    )}
                    <div className="text-[11px] text-ink-3">Medido {ago(r.state?.measuredAt)}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {editing && <ReservoirForm r={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function ReservoirForm({ r, onClose }: { r: Partial<Reservoir>; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({
    name: r.name ?? '',
    deviceId: r.deviceId ?? '',
    groupName: r.groupName ?? '',
    capacityLiters: String(r.capacityLiters ?? ''),
    heightCm: String(r.heightCm ?? ''),
    minLevelPercent: String(r.minLevelPercent ?? 20),
    maxLevelPercent: String(r.maxLevelPercent ?? 95),
    active: r.active ?? true,
  });
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((s) => ({ ...s, [k]: v }));
  const n = (v: string) => (v ? Number(v.replace(',', '.')) : undefined);
  const body = () => ({
    name: f.name,
    deviceId: f.deviceId || undefined,
    groupName: f.groupName || undefined,
    capacityLiters: n(f.capacityLiters),
    heightCm: n(f.heightCm),
    minLevelPercent: n(f.minLevelPercent),
    maxLevelPercent: n(f.maxLevelPercent),
    active: f.active,
  });
  const done = (msg: string) => {
    void qc.invalidateQueries({ queryKey: ['reservoirs'] });
    toast(msg);
    onClose();
  };
  const save = useMutation({
    mutationFn: () => (r.id ? api.patch(`/admin/reservoirs/${r.id}`, body()) : api.post('/admin/reservoirs', body())),
    onSuccess: () => done(r.id ? 'Reservatório atualizado' : 'Reservatório cadastrado'),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const del = useMutation({ mutationFn: () => api.del(`/admin/reservoirs/${r.id}`), onSuccess: () => done('Reservatório excluído') });
  return (
    <Modal
      title={r.id ? 'Editar reservatório' : 'Novo reservatório'}
      open
      onClose={onClose}
      wide
      footer={
        <>
          {r.id && (
            <button className="btn btn-danger mr-auto" onClick={() => confirm('Excluir este reservatório?') && del.mutate()}>
              <Trash2 size={14} /> Excluir
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!f.name || !f.capacityLiters || save.isPending} onClick={() => save.mutate()}>
            Salvar
          </button>
        </>
      }
    >
      <Field label="Nome">
        <input className="input" value={f.name} onChange={(e) => set('name')(e.target.value)} placeholder="Caixa superior - Torre 1" />
      </Field>
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <Field label="Capacidade (litros)">
          <input className="input" value={f.capacityLiters} onChange={(e) => set('capacityLiters')(e.target.value)} />
        </Field>
        <Field label="Altura útil (cm)" hint="Converte nível em cm para %.">
          <input className="input" value={f.heightCm} onChange={(e) => set('heightCm')(e.target.value)} />
        </Field>
        <Field label="Nível mínimo seguro (%)">
          <input className="input" value={f.minLevelPercent} onChange={(e) => set('minLevelPercent')(e.target.value)} />
        </Field>
        <Field label="Nível máximo (%)" hint="Acima disso há risco de transbordo.">
          <input className="input" value={f.maxLevelPercent} onChange={(e) => set('maxLevelPercent')(e.target.value)} />
        </Field>
        <Field label="Grupo (condomínio, cliente, região)">
          <input className="input" value={f.groupName} onChange={(e) => set('groupName')(e.target.value)} />
        </Field>
        <Field label="Ativo">
          <div className="pt-1.5">
            <Toggle checked={f.active} onChange={set('active')} />
          </div>
        </Field>
      </div>
      <Field label="Sensor de nível (dispositivo)">
        <DevicePicker value={f.deviceId} onChange={set('deviceId')} prefer="reservoir" />
      </Field>
    </Modal>
  );
}
