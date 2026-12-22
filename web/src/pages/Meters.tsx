import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeftRight, FileSpreadsheet, Gauge, ListPlus, Pencil, Plus, Trash2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { DevicePicker } from '../components/DevicePicker';
import { ConsumptionCompare } from '../components/ConsumptionCompare';
import { AddDevicesModal, ImportMetersModal } from '../components/MeterBulk';
import { ReplaceMeterModal } from '../components/ReplaceMeter';
import { Empty, Field, Modal, PageHeader, Spinner, StatusPill, Tag, Toggle, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, num, utilityLabel } from '../lib/format';
import { latestIndex, useDeviceIndex, useFleetLatest, useMeters } from '../lib/queries';
import type { MeterAssignRow } from '../lib/meterImport';
import type { ConsumptionReport, Meter } from '../lib/types';
import { useCondos } from './Condominiums';
import { ViewSwitch } from './Reservoirs';

function startOfToday() {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.toISOString();
}

export function MetersPage() {
  const { data: meters, isLoading } = useMeters();
  const { data: latest } = useFleetLatest();
  const { data: today } = useQuery({
    queryKey: ['consumption-today-day'],
    queryFn: () => api.get<ConsumptionReport>('/admin/reports/consumption', { from: startOfToday(), bucket: '1 day' }),
    refetchInterval: 120_000,
  });
  const devices = useDeviceIndex();
  const { can } = useAuth();
  const navigate = useNavigate();
  const [condo, setCondo] = useState('');
  const [q, setQ] = useState('');
  const [editing, setEditing] = useState<Partial<Meter> | null>(null);
  const [replacing, setReplacing] = useState<Meter | null>(null);
  const [bulk, setBulk] = useState<'devices' | 'sheet' | null>(null);
  const li = latestIndex(latest);
  const todayBy = new Map((today?.totals ?? []).map((t) => [t.meterId, t.total]));
  const condos = [...new Map((meters ?? []).filter((m) => m.condominiumId).map((m) => [m.condominiumId!, m.condominiumName!])).entries()].sort((a, b) =>
    a[1].localeCompare(b[1], 'pt-BR'),
  );
  const unassigned = (meters ?? []).filter((m) => !m.condominiumId).length;

  const list = useMemo(
    () =>
      (meters ?? []).filter(
        (m) =>
          (!condo || (condo === 'none' ? !m.condominiumId : m.condominiumId === condo)) &&
          (!q || `${m.code} ${m.name} ${m.consumerUnit ?? ''} ${m.unitLabel ?? ''}`.toLowerCase().includes(q.toLowerCase())),
      ),
    [meters, condo, q],
  );

  const [search, setSearch] = useSearchParams();
  const setView = (v: 'painel' | 'comparar', item?: string) => setSearch(v === 'comparar' ? { ver: 'comparar', ...(item ? { item } : {}) } : {});
  if (search.get('ver') === 'comparar')
    return (
      <>
        <PageHeader title="Medidores" subtitle="Compare o consumo entre dias ou períodos, no total ou por medidor." actions={<ViewSwitch value="comparar" onChange={(v) => setView(v)} />} />
        <ConsumptionCompare key={search.get('item') ?? 'all'} kind="meter" initialId={search.get('item') ?? undefined} />
      </>
    );

  return (
    <>
      <PageHeader
        title="Medidores"
        subtitle="Hidrômetros, medidores de energia e de gás, com leitura atual e consumo do dia."
        actions={
          <>
            <ViewSwitch value="painel" onChange={(v) => setView(v)} />
            {can('admin') && (
            <>
              <button className="btn" onClick={() => setBulk('sheet')}>
                <FileSpreadsheet size={15} /> Importar planilha
              </button>
              <button className="btn" onClick={() => setBulk('devices')}>
                <ListPlus size={15} /> Adicionar dispositivos
              </button>
              <button className="btn btn-primary" onClick={() => setEditing({})}>
                <Plus size={15} /> Novo medidor
              </button>
            </>
            )}
          </>
        }
      />
      <div className="card">
        <div className="flex flex-wrap items-center gap-3 border-b border-line p-4">
          <input className="input h-9 max-w-xs" placeholder="Código, nome ou unidade" value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="input h-9 max-w-[260px]" value={condo} onChange={(e) => setCondo(e.target.value)}>
            <option value="">Todos os condomínios</option>
            {condos.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
            {unassigned > 0 && <option value="none">Sem condomínio ({unassigned})</option>}
          </select>
          <span className="ml-auto text-xs text-ink-3">{list.length} medidores</span>
        </div>
        {isLoading ? (
          <Spinner />
        ) : !list.length ? (
          <Empty icon={<Gauge size={28} />} title="Nenhum medidor cadastrado">
            Use <b>Adicionar dispositivos</b> para transformar de uma vez os dispositivos das integrações em medidores de um condomínio, ou <b>Importar planilha</b>.
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Medidor</th>
                  <th>Tipo</th>
                  <th>Condomínio</th>
                  <th className="text-right">Leitura atual</th>
                  <th className="text-right">Vazão / potência</th>
                  <th className="text-right">Consumo hoje</th>
                  <th>Comunicação</th>
                  {can('admin') && <th />}
                </tr>
              </thead>
              <tbody>
                {list.map((m) => {
                  const d = m.deviceId ? devices.get(m.deviceId) : undefined;
                  const tot = li.get(`${m.deviceId}|volume`) ?? li.get(`${m.deviceId}|energy`);
                  const rate = li.get(`${m.deviceId}|flow`) ?? li.get(`${m.deviceId}|power`);
                  return (
                    <tr key={m.id} className={m.deviceId ? 'clickable' : ''} onClick={() => m.deviceId && navigate(`/dispositivos/${m.deviceId}`)}>
                      <td>
                        <div className="font-medium">{m.code}</div>
                        <div className="text-xs text-ink-3">
                          {m.name}
                          {m.consumerUnit && !m.condominiumName && !m.name.includes(m.consumerUnit) ? ` · ${m.consumerUnit}` : ''}
                        </div>
                      </td>
                      <td>
                        <Tag tone={m.utility === 'water' ? 'accent' : 'muted'}>{utilityLabel[m.utility]}</Tag>
                      </td>
                      <td className="text-ink-2">
                        {m.condominiumName ? (
                          <>
                            <div>{m.condominiumName}</div>
                            <div className="text-xs text-ink-3">{m.unitLabel}</div>
                          </>
                        ) : (
                          <span className="text-xs text-ink-3">Sem condomínio</span>
                        )}
                      </td>
                      <td className="tabular text-right">
                        {tot ? num(tot.value * m.multiplier, 1) : '—'} <span className="text-xs text-ink-3">{m.unit === 'm3' ? 'm³' : m.unit}</span>
                      </td>
                      <td className="tabular text-right">
                        {rate ? num(rate.value, 2) : '—'} <span className="text-xs text-ink-3">{rate?.metric === 'power' ? 'kW' : 'm³/h'}</span>
                      </td>
                      <td className="tabular text-right font-medium">
                        {todayBy.has(m.id) ? num(todayBy.get(m.id), 2) : '—'} <span className="text-xs font-normal text-ink-3">{m.unit === 'm3' ? 'm³' : m.unit}</span>
                      </td>
                      <td className="whitespace-nowrap">{d ? <div className="flex items-center gap-2"><StatusPill status={d.status} /><span className="text-xs text-ink-3">{ago(d.lastSeenAt)}</span></div> : <span className="text-xs text-ink-3">Sem dispositivo</span>}</td>
                      {can('admin') && (
                        <td className="whitespace-nowrap text-right" onClick={(e) => e.stopPropagation()}>
                          <button className="btn btn-ghost p-1.5" title="Trocar medidor" aria-label={`Trocar medidor ${m.code}`} onClick={() => setReplacing(m)}>
                            <ArrowLeftRight size={14} />
                          </button>
                          <button className="btn btn-ghost p-1.5" title="Editar" onClick={() => setEditing(m)}>
                            <Pencil size={14} />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {editing && <MeterForm meter={editing} onClose={() => setEditing(null)} />}
      {replacing && <ReplaceMeterModal meter={replacing} onClose={() => setReplacing(null)} />}
      {bulk === 'devices' && <AddDevicesModal onClose={() => setBulk(null)} />}
      {bulk === 'sheet' && <ImportMetersModal onClose={() => setBulk(null)} />}
    </>
  );
}

function MeterForm({ meter, onClose }: { meter: Partial<Meter>; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [f, setF] = useState({
    code: meter.code ?? '',
    name: meter.name ?? '',
    deviceId: meter.deviceId ?? '',
    utility: meter.utility ?? 'water',
    unit: meter.unit ?? 'm3',
    consumerUnit: meter.unitLabel ?? meter.consumerUnit ?? '',
    condominiumId: meter.condominiumId ?? '',
    multiplier: String(meter.multiplier ?? 1),
    active: meter.active ?? true,
    ignoreLeak: meter.settings?.ignoreLeak ?? false,
    ignoreAnomaly: meter.settings?.ignoreAnomaly ?? false,
    mainMeter: meter.settings?.mainMeter ?? false,
  });
  const set = (k: keyof typeof f) => (v: string | boolean) => setF((s) => ({ ...s, [k]: v }));
  const body = () => ({
    code: f.code,
    name: f.name,
    deviceId: f.deviceId || undefined,
    utility: f.utility,
    unit: f.unit,
    consumerUnit: f.consumerUnit || undefined,
    multiplier: Number(f.multiplier.replace(',', '.')) || 1,
    active: f.active,
    settings: { ...meter.settings, ignoreLeak: f.ignoreLeak, ignoreAnomaly: f.ignoreAnomaly, mainMeter: f.mainMeter },
  });
  const done = (msg: string) => {
    void qc.invalidateQueries({ queryKey: ['meters'] });
    toast(msg);
    onClose();
  };
  const { data: condoList } = useCondos();
  const save = useMutation({
    mutationFn: async () => {
      const saved = meter.id ? await api.patch<Meter>(`/admin/meters/${meter.id}`, body()) : await api.post<Meter>('/admin/meters', body());
      // condomínio e unidade: põe o medidor na unidade (criando-a se não existir) ou tira do condomínio
      const changed = f.condominiumId !== (meter.condominiumId ?? '') || (f.condominiumId && f.consumerUnit !== (meter.unitLabel ?? meter.consumerUnit ?? ''));
      if (changed) {
        const row: MeterAssignRow = f.condominiumId
          ? { meterId: saved.id, condominiumId: f.condominiumId, unit: f.consumerUnit || undefined, mainMeter: f.mainMeter || undefined }
          : { meterId: saved.id, condominiumId: null };
        const r = await api.post<{ rows: { status: string; message?: string }[] }>('/admin/meters/assign', { rows: [row] });
        if (r.rows[0]?.status === 'error') throw new Error(r.rows[0].message);
        void qc.invalidateQueries({ queryKey: ['condos'] });
      }
      return saved;
    },
    onSuccess: () => done(meter.id ? 'Medidor atualizado' : 'Medidor cadastrado'),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const del = useMutation({
    mutationFn: () => api.del(`/admin/meters/${meter.id}`),
    onSuccess: () => done('Medidor excluído'),
  });
  return (
    <Modal
      title={meter.id ? 'Editar medidor' : 'Novo medidor'}
      open
      onClose={onClose}
      wide
      footer={
        <>
          {meter.id && (
            <button className="btn btn-danger mr-auto" onClick={() => confirm('Excluir este medidor? As leituras do dispositivo continuam guardadas.') && del.mutate()}>
              <Trash2 size={14} /> Excluir
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!f.code || !f.name || save.isPending} onClick={() => save.mutate()}>
            Salvar
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <Field label="Código / nº de série">
          <input className="input" value={f.code} onChange={(e) => set('code')(e.target.value)} placeholder="HD-000123" />
        </Field>
        <Field label="Nome">
          <input className="input" value={f.name} onChange={(e) => set('name')(e.target.value)} placeholder="Apto 101 - Bloco A" />
        </Field>
        <Field label="Tipo">
          <select className="input" value={f.utility} onChange={(e) => { set('utility')(e.target.value); set('unit')(e.target.value === 'energy' ? 'kWh' : 'm3'); }}>
            <option value="water">Água</option>
            <option value="energy">Energia</option>
            <option value="gas">Gás</option>
          </select>
        </Field>
        <Field label="Unidade do totalizador">
          <input className="input" value={f.unit} onChange={(e) => set('unit')(e.target.value)} />
        </Field>
        <Field label="Condomínio">
          <select className="input" value={f.condominiumId} onChange={(e) => set('condominiumId')(e.target.value)}>
            <option value="">Sem condomínio</option>
            {condoList?.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Unidade" hint={f.condominiumId ? 'Ex.: Bloco A 101. Se não existir no condomínio, é criada.' : undefined}>
          <input className="input" value={f.consumerUnit} onChange={(e) => set('consumerUnit')(e.target.value)} placeholder="Bloco A 101" />
        </Field>
        <Field label="Multiplicador" hint="Fator aplicado ao valor bruto (ex.: litros por pulso).">
          <input className="input" value={f.multiplier} onChange={(e) => set('multiplier')(e.target.value)} />
        </Field>
        <Field label="Ativo">
          <div className="pt-1.5">
            <Toggle checked={f.active} onChange={set('active')} />
          </div>
        </Field>
      </div>
      <Field label="Dispositivo de telemetria" hint={meter.deviceId && f.deviceId !== meter.deviceId ? 'Se o medidor foi trocado, cancele e use "Trocar medidor" na lista: mudar aqui não leva o histórico.' : 'De onde vêm as leituras deste medidor.'}>
        <DevicePicker value={f.deviceId} onChange={set('deviceId')} prefer="meter" />
      </Field>
      <div className="mb-1 text-sm font-medium">Análises deste medidor</div>
      <div className="mb-2 text-xs text-ink-2">Para medidores que consomem fora do comum de propósito, como piscina, irrigação ou reposição de reservatório.</div>
      <div className="space-y-2">
        <label className="flex items-center justify-between gap-4 rounded-lg bg-surface-2 px-3 py-2.5 text-sm">
          <span>Não apontar suspeita de vazamento (consumo de madrugada)</span>
          <Toggle checked={f.ignoreLeak} onChange={set('ignoreLeak')} />
        </label>
        <label className="flex items-center justify-between gap-4 rounded-lg bg-surface-2 px-3 py-2.5 text-sm">
          <span>Não apontar consumo fora do padrão</span>
          <Toggle checked={f.ignoreAnomaly} onChange={set('ignoreAnomaly')} />
        </label>
        <label className="flex items-center justify-between gap-4 rounded-lg bg-surface-2 px-3 py-2.5 text-sm">
          <span>
            Medidor geral (entrada do condomínio)
            <span className="block text-xs text-ink-3">Fica fora da soma e do ranking das unidades e é comparado com elas nas Análises.</span>
          </span>
          <Toggle checked={f.mainMeter} onChange={set('mainMeter')} />
        </label>
      </div>
    </Modal>
  );
}
