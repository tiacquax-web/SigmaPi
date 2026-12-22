import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Camera, Check, ImageOff, Send, Settings2, Smartphone, Undo2, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { SelfReadingModal } from '../components/SelfReadingModal';
import { FieldPhoto } from '../components/FieldPhoto';
import { Empty, ErrorBox, Modal, PageHeader, Segmented, Spinner, Tag, Toggle, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime, fieldIssueLabel, fieldOccurrenceLabel, num, unitText, utilityLabel } from '../lib/format';
import { parseReadingValue } from '../lib/manualReadings';
import type { FieldReading, FieldSettings, FieldSettingsInfo, FieldStatus } from '../lib/types';
import { useCondos } from './Condominiums';

const PAGE = 30;
interface FieldList {
  total: number;
  pending: number;
  items: FieldReading[];
}

export function FieldReadingsPage() {
  const { can, user } = useAuth();
  const [params, setParams] = useSearchParams();
  const status = (params.get('situacao') as FieldStatus) || 'review';
  const condominiumId = params.get('condominio') ?? '';
  const [limit, setLimit] = useState(PAGE);
  const [settings, setSettings] = useState(false);
  const [self, setSelf] = useState(false);
  const condos = useCondos();
  const set = (k: string, v: string) => {
    setLimit(PAGE);
    setParams((p) => {
      if (v) p.set(k, v);
      else p.delete(k);
      return p;
    }, { replace: true });
  };
  const { data, isLoading, error } = useQuery({
    queryKey: ['field-readings', status, condominiumId, limit],
    queryFn: () => api.get<FieldList>('/admin/field/readings', { status, condominiumId, limit }),
    refetchInterval: 30_000,
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <PageHeader
        title="Leituras em campo"
        subtitle="Leituras feitas no local, com foto. As duvidosas só entram no consumo depois da conferência."
        actions={
          <>
            {can('admin') && !user?.condominiumId && (
              <button className="btn" onClick={() => setSettings(true)}>
                <Settings2 size={15} /> Ajustes
              </button>
            )}
            {can('operator') && (
              <button className="btn" onClick={() => setSelf(true)}>
                <Send size={15} /> Pedir aos moradores
              </button>
            )}
            {can('operator') && (
              <Link className="btn btn-primary" to="/leitura">
                <Smartphone size={15} /> Fazer leitura
              </Link>
            )}
          </>
        }
      />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Segmented
          value={status}
          onChange={(v) => set('situacao', v)}
          options={[
            { value: 'review', label: `Para conferir${data ? ` (${data.pending})` : ''}` },
            { value: 'accepted', label: 'Aceitas' },
            { value: 'rejected', label: 'Descartadas' },
          ]}
        />
        {(condos.data?.length ?? 0) > 1 && (
          <select className="input w-auto" aria-label="Condomínio" value={condominiumId} onChange={(e) => set('condominio', e.target.value)}>
            <option value="">Todos os condomínios</option>
            {condos.data!.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
      </div>
      {error ? (
        <ErrorBox error={error} />
      ) : isLoading || !data ? (
        <Spinner />
      ) : !data.items.length ? (
        <div className="card">
          <Empty icon={<Camera size={28} />} title={status === 'review' ? 'Nada para conferir' : 'Nenhuma leitura aqui'}>
            {can('admin') && 'Para começar, crie um usuário com o perfil Leiturista. Ele entra neste mesmo endereço pelo celular e já vê a tela de leitura.'}
          </Empty>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {data.items.map((f) => (
              <ReadingCard key={`${f.id}-${f.status}`} f={f} canReview={can('operator')} />
            ))}
          </div>
          {data.total > data.items.length && (
            <button className="btn mx-auto mt-4 flex" onClick={() => setLimit((l) => Math.min(200, l + PAGE))} disabled={limit >= 200}>
              Mostrar mais ({data.total - data.items.length})
            </button>
          )}
        </>
      )}
      {self && <SelfReadingModal condos={condos.data ?? []} initial={condominiumId} onClose={() => setSelf(false)} />}
      {settings && <SettingsModal onClose={() => setSettings(false)} />}
    </>
  );
}

function ReadingCard({ f, canReview }: { f: FieldReading; canReview: boolean }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [typed, setTyped] = useState(f.value === null ? '' : String(f.value).replace('.', ','));
  const value = parseReadingValue(typed);
  const valid = value !== null && !Number.isNaN(value);
  const unit = unitText(f.unit);
  const consumption = valid && f.previousValue !== null ? value - f.previousValue : null;
  const review = useMutation({
    mutationFn: (action: 'accept' | 'reject') => api.post(`/admin/field/readings/${f.id}/review`, { action, ...(action === 'accept' ? { value } : {}) }),
    onSuccess: (_r, action) => {
      toast(action === 'accept' ? `${f.unitLabel ?? f.meterCode}: leitura aceita` : `${f.unitLabel ?? f.meterCode}: leitura descartada`);
      void qc.invalidateQueries();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const pending = f.status === 'review';

  return (
    <article className="card flex flex-col overflow-hidden sm:flex-row">
      <div className="h-56 shrink-0 bg-surface-2 sm:h-auto sm:min-h-56 sm:w-52">
        {f.hasPhoto ? (
          <FieldPhoto id={f.id} alt={`Visor do medidor ${f.meterCode}, ${f.unitLabel ?? ''}`} />
        ) : (
          <div className="grid h-full place-items-center text-ink-3">
            <span className="flex flex-col items-center gap-1 text-xs">
              <ImageOff size={22} /> Sem foto
            </span>
          </div>
        )}
      </div>
      <div className="flex min-w-0 flex-1 flex-col p-4">
        <div className="font-semibold">{f.unitLabel ?? f.meterCode}</div>
        <div className="text-xs text-ink-2">
          {f.condominiumName} · {utilityLabel[f.utility]} · {f.meterCode}
        </div>
        <div className="my-2 flex flex-wrap gap-1.5">
          {f.occurrence && <Tag tone="warning">{fieldOccurrenceLabel[f.occurrence]}</Tag>}
          {f.issues.map((i) => (
            <Tag key={i} tone={i === 'no_change' ? 'muted' : 'warning'}>
              {fieldIssueLabel[i] ?? i}
            </Tag>
          ))}
          {f.telemetryValue !== null && <Tag>Só conferência</Tag>}
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
          <dt className="text-ink-2">Anterior</dt>
          <dd className="tabular">{f.previousValue === null ? 'Sem leitura anterior' : `${num(f.previousValue, 3)} ${unit}, ${dateTime(f.previousAt)}`}</dd>
          {!pending && f.value !== null && (
            <>
              <dt className="text-ink-2">Leitura</dt>
              <dd className="tabular font-medium">
                {num(f.value, 3)} {unit}
                {f.originalValue !== null && <span className="font-normal text-ink-2"> (enviada: {num(f.originalValue, 3)})</span>}
              </dd>
            </>
          )}
          {consumption !== null && (
            <>
              <dt className="text-ink-2">Consumo</dt>
              <dd className="tabular">
                {num(consumption, 3)} {unit}
              </dd>
            </>
          )}
          {f.telemetryValue !== null && (
            <>
              <dt className="text-ink-2">Telemetria</dt>
              <dd className="tabular">
                {num(f.telemetryValue, 3)} {unit}
              </dd>
            </>
          )}
          {f.aiStatus && (
            <>
              <dt className="text-ink-2">Lido pela IA</dt>
              <dd className="tabular">
                <AiResult f={f} unit={unit} />
                {pending && canReview && f.ai && f.ai.value !== null && f.ai.value !== value && (
                  <button className="ml-2 text-accent hover:underline" onClick={() => setTyped(String(f.ai!.value).replace('.', ','))}>
                    usar este valor
                  </button>
                )}
              </dd>
            </>
          )}
          <dt className="text-ink-2">Lida por</dt>
          <dd>
            {f.readerName ?? 'Sem nome'}, {dateTime(f.readAt)}
            {f.latitude !== null && f.longitude !== null && (
              <>
                {' · '}
                <a className="text-accent hover:underline" href={`https://www.openstreetmap.org/?mlat=${f.latitude}&mlon=${f.longitude}#map=18/${f.latitude}/${f.longitude}`} target="_blank" rel="noreferrer">
                  ver local
                </a>
              </>
            )}
          </dd>
          {f.note && (
            <>
              <dt className="text-ink-2">Observação</dt>
              <dd>{f.note}</dd>
            </>
          )}
          {f.reviewedBy && !pending && (
            <>
              <dt className="text-ink-2">Conferida por</dt>
              <dd>
                {f.reviewedBy}, {dateTime(f.reviewedAt)}
              </dd>
            </>
          )}
        </dl>
        {pending && consumption !== null && consumption < 0 && (
          <p className="mt-3 text-xs text-ink-2">Menor que a anterior: se foi troca ou virada do medidor, o consumo do período fica sem valor até ser ajustado.</p>
        )}
        {canReview && (
          <div className="mt-auto flex flex-wrap items-end gap-2 pt-4">
            {pending ? (
              <>
                <label className="min-w-32 flex-1">
                  <span className="label">Leitura certa ({unit})</span>
                  <input className="input tabular" inputMode="decimal" value={typed} onChange={(e) => setTyped(e.target.value)} />
                </label>
                <button className="btn btn-primary" disabled={!valid || review.isPending} onClick={() => review.mutate('accept')}>
                  <Check size={15} /> {valid && f.value !== null && value !== f.value ? 'Corrigir e aceitar' : 'Aceitar'}
                </button>
                <button className="btn btn-danger" disabled={review.isPending} onClick={() => review.mutate('reject')}>
                  <X size={15} /> Descartar
                </button>
              </>
            ) : f.status === 'accepted' ? (
              <button className="btn btn-ghost text-critical" disabled={review.isPending} onClick={() => review.mutate('reject')}>
                <X size={15} /> Descartar e tirar do consumo
              </button>
            ) : (
              f.value !== null && (
                <button className="btn" disabled={review.isPending} onClick={() => review.mutate('accept')}>
                  <Undo2 size={15} /> Voltar a aceitar
                </button>
              )
            )}
          </div>
        )}
      </div>
    </article>
  );
}

function AiResult({ f, unit }: { f: FieldReading; unit: string }) {
  if (f.aiStatus === 'failed') return <span className="text-ink-2">Não respondeu para esta foto</span>;
  if (!f.ai) return <span className="text-ink-2">Lendo a foto…</span>;
  return (
    <>
      {f.ai.value === null ? 'Ilegível' : `${num(f.ai.value, 3)} ${unit}`}
      {f.ai.confidence === 'low' && f.ai.value !== null && <span className="text-ink-2"> (sem certeza)</span>}
      {f.ai.reason && <span className="block text-xs text-ink-2">{f.ai.reason}</span>}
    </>
  );
}

function SettingsModal({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, error } = useQuery({ queryKey: ['field-settings'], queryFn: () => api.get<FieldSettingsInfo>('/admin/field/settings') });
  const save = useMutation({
    mutationFn: (patch: Partial<FieldSettings>) => api.patch<FieldSettingsInfo>('/admin/field/settings', patch),
    onSuccess: (s) => qc.setQueryData(['field-settings'], s),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const row = (key: keyof FieldSettings, title: string, help: string) => (
    <label className="flex items-start gap-3 py-3 text-sm">
      <Toggle checked={!!data?.[key]} disabled={!data || save.isPending} onChange={(v) => save.mutate({ [key]: v })} />
      <span>
        <span className="font-medium">{title}</span>
        <span className="block text-ink-2">{help}</span>
      </span>
    </label>
  );
  return (
    <Modal title="Ajustes da leitura em campo" open onClose={onClose}>
      {error && <ErrorBox error={error} />}
      {row('requirePhoto', 'Exigir foto', 'Desligado, a foto fica opcional, menos nas leituras travadas.')}
      {row('saveLocation', 'Guardar a localização', 'Registra onde o celular estava em cada leitura. O leiturista precisa autorizar no aparelho.')}
      {row('reviewSelf', 'Conferir toda leitura do morador', 'Ligado, a leitura enviada pelo morador só vale depois que alguém confere a foto (ou a IA, se estiver ligada). Desligado, só as duvidosas vão para conferência.')}
      {!!data?.ai.limit && (
        <>
          {row('aiReading', 'Conferir a foto com IA', 'A IA lê a foto sem saber o valor digitado. Se não bater ou a foto estiver ruim, a leitura vai para conferência. Só a foto é enviada ao serviço de IA (Claude, da Anthropic), sem nome nem unidade.')}
          <p className="pb-2 text-xs text-ink-2">
            Este mês: {num(data.ai.used, 0)} de {num(data.ai.limit, 0)} fotos. Ao chegar no limite, as leituras seguem sem a IA.
          </p>
        </>
      )}
      <p className="mt-2 text-xs text-ink-3">Vale para todos os condomínios da empresa. O celular recebe a mudança na próxima atualização com internet.</p>
    </Modal>
  );
}
