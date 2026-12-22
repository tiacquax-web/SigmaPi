import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, CircleAlert, CircleCheck, Copy, Download, FileText, Pencil, Plug, Plus, RefreshCw, Trash2, Upload, Zap } from 'lucide-react';
import { useState } from 'react';
import { GenericConnector } from '../components/connector/GenericConnector';
import { ImportRows } from '../components/connector/ImportRows';
import { Empty, Field, Modal, PageHeader, Spinner, Tag, Toggle, useToast } from '../components/ui';
import { api } from '../lib/api';
import { GENERIC_CODE, sourceOf } from '../lib/connector';
import { parseReadingsCsv } from '../lib/csv';
import { ago, dateTime } from '../lib/format';
import { useConnections, useDevices } from '../lib/queries';
import { useCondos } from './Condominiums';
import type { Connection, ProviderHealth, ProviderHealthStatus, ProviderInfo, SyncResult } from '../lib/types';

export function IntegrationsPage() {
  const { data: conns, isLoading } = useConnections();
  const { data: providers } = useQuery({ queryKey: ['providers'], queryFn: () => api.get<ProviderInfo[]>('/admin/providers') });
  const { data: devices } = useDevices();
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<Partial<Connection> | null>(null);
  const [importing, setImporting] = useState<Connection | null>(null);
  const [files, setFiles] = useState<Connection | null>(null);
  const { data: mqttStatus } = useQuery({ queryKey: ['mqtt-status'], queryFn: () => api.get<MqttStatus[]>('/admin/mqtt/status'), refetchInterval: 30_000 });
  const mqttInfo = new Map((mqttStatus ?? []).map((m) => [m.connectionId, m]));
  const mqttBy = new Map((mqttStatus ?? []).map((m) => [m.connectionId, m.connected]));
  const providerName = new Map((providers ?? []).map((p) => [p.code, p.name]));

  const test = useMutation({
    mutationFn: (id: string) => api.post<{ ok: boolean; checks?: string[]; health?: ProviderHealth }>(`/admin/connections/${id}/test`),
    onSuccess: (r) => {
      const nothing = r.checks?.length === 1 && r.checks[0].startsWith('Nada foi testado');
      toast(r.checks?.length ? r.checks.join('. ') : 'O provedor respondeu', nothing ? 'info' : r.health && r.health.status !== 'ok' ? 'error' : 'good');
      void qc.invalidateQueries({ queryKey: ['connections'] });
    },
    onError: (e) => toast(`Falha no teste: ${(e as Error).message}`, 'error'),
  });
  const sync = useMutation({
    mutationFn: (id: string) => api.post<SyncResult & Partial<AcquaxExportResult>>(`/admin/connections/${id}/sync`),
    onSuccess: (r) => {
      if (r.sent !== undefined) {
        toast(
          r.sent
            ? `Enviado ao AcquaX: ${r.sent} níveis, ${r.created ?? 0} gravados, ${r.duplicates ?? 0} já existiam, ${r.refused ?? 0} recusados${r.errors?.length ? `. ${r.errors[0]}` : ''}`
            : 'Nada novo para enviar ao AcquaX',
          r.refused ? 'error' : 'good',
        );
        void qc.invalidateQueries({ queryKey: ['connections'] });
        return;
      }
      const extra = [r.alarms ? `${r.alarms} alarmes novos` : '', r.warnings?.length ? r.warnings[0] : ''].filter(Boolean).join('. ');
      toast(`Sincronizado: ${r.devices} dispositivos, ${r.readings} leituras novas${extra ? `. ${extra}` : ''}`, r.warnings?.length ? 'info' : 'good');
      void qc.invalidateQueries({ queryKey: ['connections'] });
      void qc.invalidateQueries({ queryKey: ['devices'] });
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  const health = useMutation({
    mutationFn: (id: string) => api.post<ProviderHealth | null>(`/admin/connections/${id}/health`),
    onSuccess: (h) => {
      toast(h ? `Serviço do provedor: ${HEALTH_LABEL[h.status]}` : 'Este provedor não informa status de saúde', h && h.status !== 'ok' ? 'error' : 'good');
      void qc.invalidateQueries({ queryKey: ['connections'] });
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  const batchRun = useMutation({
    mutationFn: (id: string) => api.post<{ filesFound: number; filesProcessed: number; readingsInserted: number; alarms: number; errors: string[] }>(`/admin/connections/${id}/batch/import`),
    onSuccess: (r) => {
      toast(`${r.filesProcessed} de ${r.filesFound} arquivos novos, ${r.readingsInserted} leituras, ${r.alarms} alarmes${r.errors.length ? `, ${r.errors.length} erros` : ''}`, r.errors.length ? 'error' : 'good');
      void qc.invalidateQueries();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  const webhookUrl = (id: string) => `${window.location.origin}/api/integrations/webhooks/${id}`;

  return (
    <>
      <PageHeader
        title="Integrações"
        subtitle="Contas dos provedores de telemetria. Os dados chegam por arquivos (Batch), MQTT, webhook ou coleta automática pela API do provedor."
        actions={
          <button className="btn btn-primary" onClick={() => setEditing({})}>
            <Plus size={15} /> Nova conexão
          </button>
        }
      />
      {isLoading ? (
        <Spinner />
      ) : !conns?.length ? (
        <div className="card">
          <Empty icon={<Plug size={28} />} title="Nenhuma integração ainda">
            Clique em Nova conexão e escolha o fornecedor. Se a marca não estiver na lista, use "Outra marca ou sistema".
          </Empty>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {conns.map((c) => {
            const outbound = !!providers?.find((p) => p.code === c.providerCode)?.outbound;
            if (outbound) return <OutboundCard key={c.id} c={c} name={providerName.get(c.providerCode) ?? c.providerCode} onEdit={() => setEditing(c)} onTest={() => test.mutate(c.id)} onSend={() => sync.mutate(c.id)} busy={test.isPending || sync.isPending} />;
            const count = devices?.filter((d) => d.connectionId === c.id).length ?? 0;
            const online = devices?.filter((d) => d.connectionId === c.id && d.status === 'online').length ?? 0;
            return (
              <div key={c.id} className="card p-5">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold">{c.name}</span>
                      {!c.enabled && <Tag>Desativada</Tag>}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
                      {providerName.get(c.providerCode) ?? c.providerCode}
                      {!!c.settings?.batch && <Tag tone="accent">Batch</Tag>}
                      {!!c.settings?.mqtt && (
                        <span
                          title={
                            mqttInfo.get(c.id)?.lastMessageAt
                              ? `${mqttInfo.get(c.id)?.messages ?? 0} mensagens desde a conexão; última ${ago(mqttInfo.get(c.id)!.lastMessageAt!)}`
                              : 'Nenhuma mensagem recebida desde a conexão'
                          }
                        >
                          <Tag tone={mqttInfo.get(c.id)?.refusedTopics?.length ? 'warning' : mqttBy.get(c.id) ? 'good' : 'muted'}>
                            MQTT {mqttInfo.get(c.id)?.refusedTopics?.length ? 'tópico recusado' : mqttBy.get(c.id) ? 'conectado' : 'desconectado'}
                            {mqttBy.get(c.id) && !mqttInfo.get(c.id)?.refusedTopics?.length
                              ? mqttInfo.get(c.id)?.lastMessageAt
                                ? ` · última mensagem ${ago(mqttInfo.get(c.id)!.lastMessageAt!)}`
                                : ' · sem mensagens ainda'
                              : ''}
                          </Tag>
                        </span>
                      )}
                    </div>
                  </div>
                  <button className="btn btn-ghost p-1.5" onClick={() => setEditing(c)}>
                    <Pencil size={14} />
                  </button>
                </div>
                <div className="mt-4 grid grid-cols-3 gap-3 text-sm">
                  <div>
                    <div className="text-xs text-ink-3">Dispositivos</div>
                    <div className="font-semibold">
                      {online}/{count} <span className="text-xs font-normal text-ink-3">online</span>
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-ink-3">Última coleta</div>
                    <div className="font-semibold">{ago(c.lastSyncAt)}</div>
                  </div>
                  <div>
                    <div className="text-xs text-ink-3">Situação</div>
                    <div className={`flex items-center gap-1 font-semibold ${c.lastError ? 'text-critical' : 'text-good'}`}>
                      {c.lastError ? <CircleAlert size={14} /> : <CircleCheck size={14} />}
                      {c.lastError ? 'Com erro' : 'OK'}
                    </div>
                  </div>
                </div>
                {c.lastError && <div className="mt-3 rounded-lg bg-critical/10 px-3 py-2 text-xs text-critical">{c.lastError}</div>}
                {!!c.settings?.mqtt && mqttInfo.get(c.id) && <MqttDetails s={mqttInfo.get(c.id)!} />}
                {c.health && <HealthBox health={c.health} />}
                {c.nextSyncAt && new Date(c.nextSyncAt).getTime() > Date.now() && (
                  <div className="mt-2 text-xs text-ink-3">
                    Próxima coleta automática: {dateTime(c.nextSyncAt)}
                    {c.failureCount ? ` (aguardando após ${c.failureCount} falha${c.failureCount > 1 ? 's' : ''})` : ''}
                  </div>
                )}
                {providers?.find((p) => p.code === c.providerCode)?.webhook !== false && (c.providerCode !== GENERIC_CODE || sourceOf(c.settings) === 'webhook') && (
                <div className="mt-4">
                  <div className="label">URL do webhook (configure no painel do provedor)</div>
                  <div className="flex gap-2">
                    <code className="input truncate font-mono text-xs">{webhookUrl(c.id)}</code>
                    <button
                      className="btn px-2.5"
                      title="Copiar"
                      onClick={() => {
                        void navigator.clipboard.writeText(webhookUrl(c.id));
                        toast('URL copiada');
                      }}
                    >
                      <Copy size={14} />
                    </button>
                  </div>
                </div>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  {(c.providerCode !== GENERIC_CODE || sourceOf(c.settings) === 'api') && (
                    <>
                      <button className="btn" disabled={test.isPending} onClick={() => test.mutate(c.id)}>
                        <Zap size={14} /> Testar conexão
                      </button>
                      <button className="btn" disabled={sync.isPending} onClick={() => sync.mutate(c.id)}>
                        <RefreshCw size={14} className={sync.isPending && sync.variables === c.id ? 'animate-spin' : ''} /> Sincronizar agora
                      </button>
                    </>
                  )}
                  {c.providerCode === 'tim' && (
                    <button className="btn" disabled={health.isPending} onClick={() => health.mutate(c.id)}>
                      <Activity size={14} /> Verificar saúde
                    </button>
                  )}
                  {!!c.settings?.batch && (
                    <>
                      <button className="btn" disabled={batchRun.isPending} onClick={() => batchRun.mutate(c.id)}>
                        <Download size={14} /> Buscar arquivos agora
                      </button>
                      <button className="btn" onClick={() => setFiles(c)}>
                        <FileText size={14} /> Arquivos
                      </button>
                    </>
                  )}
                  <button className="btn" onClick={() => setImporting(c)}>
                    <Upload size={14} /> Importar planilha
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {editing &&
        (editing.providerCode === GENERIC_CODE ? (
          <GenericConnector conn={editing} onClose={() => setEditing(null)} />
        ) : (
          <ConnectionForm conn={editing} providers={providers ?? []} onGeneric={() => setEditing({ providerCode: GENERIC_CODE })} onClose={() => setEditing(null)} />
        ))}
      {files && <BatchFiles conn={files} onClose={() => setFiles(null)} />}
      {importing &&
        (importing.providerCode === GENERIC_CODE ? (
          <ImportRows conn={importing} onClose={() => setImporting(null)} />
        ) : (
          <ImportReadings conn={importing} onClose={() => setImporting(null)} />
        ))}
    </>
  );
}

interface AcquaxExportResult {
  reservoirs: number;
  sent: number;
  created: number;
  duplicates: number;
  refused: number;
  errors: string[];
}

/** Cartão de uma integração de saída (AcquaX Control): o SigmaPi envia, não coleta. */
interface MetersLast {
  at: string;
  meters: number;
  sent: number;
  created: number;
  duplicates: number;
  refused: number;
  errors: string[];
  error?: string;
}

function OutboundCard({ c, name, onEdit, onTest, onSend, busy }: { c: Connection; name: string; onEdit: () => void; onTest: () => void; onSend: () => void; busy: boolean }) {
  const s = (c.settings ?? {}) as { reservoirs?: { enabled?: boolean }; meters?: { condominiumIds?: string[] }; metersLast?: MetersLast };
  const qc = useQueryClient();
  const toast = useToast();
  const condoCount = s.meters?.condominiumIds?.length ?? 0;
  const last = s.metersLast;
  const sendMeters = useMutation({
    mutationFn: () => api.post<MetersLast>(`/admin/connections/${c.id}/acquax/meters`),
    onSuccess: (r) => {
      toast(
        r.sent ? `Medidores enviados: ${r.sent} leituras de ${r.meters} medidores, ${r.created} gravadas, ${r.refused} recusadas${r.errors[0] ? `. ${r.errors[0]}` : ''}` : 'Nenhuma leitura nova de medidor para enviar',
        r.refused ? 'error' : 'good',
      );
      void qc.invalidateQueries({ queryKey: ['connections'] });
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  return (
    <div className="card p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-semibold">{c.name}</span>
            {!c.enabled && <Tag>Desativada</Tag>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-ink-3">
            {name}
            <Tag tone={s.reservoirs?.enabled === false ? 'muted' : 'accent'}>Reservatórios a cada 5 min{s.reservoirs?.enabled === false ? ': desligado' : ''}</Tag>
            <Tag tone={condoCount ? 'accent' : 'muted'}>{condoCount ? `Medidores 7h e 19h: ${condoCount} condomínio${condoCount > 1 ? 's' : ''}` : 'Medidores: desligado'}</Tag>
          </div>
        </div>
        <button className="btn btn-ghost p-1.5" onClick={onEdit}>
          <Pencil size={14} />
        </button>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-3 text-sm">
        <div>
          <div className="text-xs text-ink-3">Último envio</div>
          <div className="font-semibold">{ago(c.lastSyncAt)}</div>
        </div>
        <div>
          <div className="text-xs text-ink-3">Situação</div>
          <div className={`flex items-center gap-1 font-semibold ${c.lastError ? 'text-critical' : 'text-good'}`}>
            {c.lastError ? <CircleAlert size={14} /> : <CircleCheck size={14} />}
            {c.lastError ? 'Com erro' : 'OK'}
          </div>
        </div>
      </div>
      {c.lastError && <div className="mt-3 rounded-lg bg-critical/10 px-3 py-2 text-xs text-critical">{c.lastError}</div>}
      {!c.lastError && c.health?.message && <div className="mt-3 rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-2">Reservatórios: {c.health.message}</div>}
      {last && (
        <div className={`mt-2 rounded-lg px-3 py-2 text-xs ${last.error || last.refused ? 'bg-critical/10 text-critical' : 'bg-surface-2 text-ink-2'}`}>
          Medidores, envio {ago(last.at)}:{' '}
          {last.error ?? `${last.sent} leituras de ${last.meters} medidores, ${last.created} gravadas, ${last.duplicates} já existiam, ${last.refused} recusadas.`}
          {!last.error && last.errors.length > 0 && ` ${last.errors.join('; ')}`}
        </div>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        <button className="btn" disabled={busy} onClick={onTest}>
          <Zap size={14} /> Testar chave
        </button>
        <button className="btn" disabled={busy} onClick={onSend}>
          <RefreshCw size={14} /> Enviar reservatórios agora
        </button>
        {condoCount > 0 && (
          <button className="btn" disabled={busy || sendMeters.isPending} onClick={() => sendMeters.mutate()}>
            <RefreshCw size={14} className={sendMeters.isPending ? 'animate-spin' : ''} /> Enviar medidores agora
          </button>
        )}
      </div>
    </div>
  );
}

const HEALTH_LABEL: Record<ProviderHealthStatus, string> = { ok: 'operando', degraded: 'instável', down: 'fora do ar', unknown: 'sem informação' };
const HEALTH_CLASS: Record<ProviderHealthStatus, string> = {
  ok: 'bg-good/10 text-good-ink',
  degraded: 'bg-warning/10 text-warning',
  down: 'bg-critical/10 text-critical',
  unknown: 'bg-surface-2 text-ink-2',
};

function HealthBox({ health }: { health: ProviderHealth }) {
  return (
    <div className={`mt-3 rounded-lg px-3 py-2 text-xs ${HEALTH_CLASS[health.status]}`}>
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1 font-medium">
          <Activity size={13} /> Serviço do provedor {HEALTH_LABEL[health.status]}
        </span>
        <span className="opacity-75">verificado {ago(health.checkedAt)}</span>
      </div>
      {health.message && <div className="mt-1">{health.message}</div>}
      {health.collect?.note && <div className="mt-1 font-medium">Última coleta: {health.collect.note}</div>}
      {!!health.services?.length && (
        <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5">
          {health.services.map((x) => (
            <span key={x.name}>
              {x.name}: {HEALTH_LABEL[x.status]}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

type Driver = 's3' | 'azure' | 'gcs' | 'local';
const DRIVER_FIELDS: Record<Driver, { settings: [string, string][]; secrets: [string, string][] }> = {
  s3: { settings: [['bucket', 'Bucket'], ['region', 'Região (ex.: sa-east-1)'], ['endpoint', 'Endpoint (opcional, S3 compatível)'], ['prefix', 'Prefixo (pasta)']], secrets: [['accessKeyId', 'Access Key ID'], ['secretAccessKey', 'Secret Access Key']] },
  azure: { settings: [['accountUrl', 'URL da conta (https://<conta>.blob.core.windows.net)'], ['bucket', 'Container'], ['prefix', 'Prefixo (pasta)']], secrets: [['tenantId', 'Tenant ID'], ['clientId', 'Client ID'], ['clientSecret', 'Client Secret']] },
  gcs: { settings: [['bucket', 'Bucket'], ['prefix', 'Prefixo (pasta)']], secrets: [['projectId', 'Project ID'], ['credentialsJson', 'JSON da conta de serviço']] },
  local: { settings: [['path', 'Pasta no servidor'], ['prefix', 'Prefixo']], secrets: [] },
};

function ConnectionForm({ conn, providers, onGeneric, onClose }: { conn: Partial<Connection>; providers: ProviderInfo[]; onGeneric: () => void; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const settings0 = (conn.settings ?? {}) as Record<string, any>;
  const [providerCode, setProvider] = useState(conn.providerCode ?? providers[0]?.code ?? 'grouplink');
  const [name, setName] = useState(conn.name ?? '');
  const [enabled, setEnabled] = useState(conn.enabled ?? true);
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const [baseUrl, setBaseUrl] = useState(String(settings0.baseUrl ?? ''));
  const [webhookSecret, setSecret] = useState('');
  const [useBatch, setUseBatch] = useState(!!settings0.batch);
  const [batch, setBatch] = useState<Record<string, string>>({ driver: 's3', ...(settings0.batch ?? {}) });
  const [useMqtt, setUseMqtt] = useState(!!settings0.mqtt);
  const [mqtt, setMqtt] = useState({
    url: String(settings0.mqtt?.url ?? ''),
    topics: (settings0.mqtt?.topics ?? []).join(', '),
    deviceIdTopicLevel: settings0.mqtt?.deviceIdTopicLevel !== undefined ? String(settings0.mqtt.deviceIdTopicLevel) : '',
    clientId: String(settings0.mqtt?.clientId ?? ''),
  });
  const isGroupLink = (conn.providerCode ?? providerCode) === 'grouplink';
  const isTim = (conn.providerCode ?? providerCode) === 'tim';
  const [tim, setTim] = useState({
    units: ((settings0.filters?.units ?? []) as string[]).join(', '),
    pollIntervalMinutes: String(settings0.limits?.pollIntervalMinutes ?? ''),
    reverse_flow: String(settings0.alarmSeverity?.reverse_flow ?? 'critical'),
    consumption_over_limit: String(settings0.alarmSeverity?.consumption_over_limit ?? 'warning'),
    other: String(settings0.alarmSeverity?.other ?? 'warning'),
  });
  const isMetam = (conn.providerCode ?? providerCode) === 'metam';
  const isAcquax = (conn.providerCode ?? providerCode) === 'acquax';
  const [acquaxReservoirs, setAcquaxReservoirs] = useState(settings0.reservoirs?.enabled !== false);
  const [acquaxCondos, setAcquaxCondos] = useState<string[]>(settings0.meters?.condominiumIds ?? []);
  const { data: condos } = useCondos();
  const [metam, setMetam] = useState({
    locations: ((settings0.filters?.locations ?? []) as number[]).join(', '),
    clients: ((settings0.filters?.clients ?? []) as number[]).join(', '),
    pollIntervalMinutes: String(settings0.limits?.pollIntervalMinutes ?? ''),
    importAlerts: settings0.importAlerts !== false,
    reservoirsSync: settings0.reservoirs?.sync !== false,
    reservoirsCreate: settings0.reservoirs?.autoCreate !== false,
    backfillDays: String(settings0.backfillDays ?? ''),
    configRefreshHours: String(settings0.limits?.configRefreshHours ?? ''),
  });
  const ADVANCED_KEYS = ['endpoints', 'method', 'request', 'auth', 'fields', 'unitMetrics', 'alarmCodes', 'timezone'];
  const GROUPLINK_MQTT_URL = 'mqtts://mqtt.grouplinknetwork.com:8883';
  const SPC_MQTT = { url: 'mqtts://spc-api.nouvenn.com:8883', topics: ['spc/integration/custom/consumption'], clientIdFromUsername: true, qos: 1 };
  const [advanced, setAdvanced] = useState(() => {
    const picked = Object.fromEntries(Object.entries(settings0).filter(([k]) => ADVANCED_KEYS.includes(k)));
    return Object.keys(picked).length ? JSON.stringify(picked, null, 2) : '';
  });
  const [advancedError, setAdvancedError] = useState('');
  const driver = (batch.driver ?? 's3') as Driver;
  const secret = (k: string, label: string, multiline = false) => (
    <Field key={k} label={label} hint={conn.id ? 'Em branco mantém o valor atual.' : undefined}>
      {multiline ? (
        <textarea className="input h-24 font-mono text-xs" value={secrets[k] ?? ''} onChange={(e) => setSecrets((s) => ({ ...s, [k]: e.target.value }))} />
      ) : (
        <input className="input" type="password" autoComplete="off" value={secrets[k] ?? ''} onChange={(e) => setSecrets((s) => ({ ...s, [k]: e.target.value }))} />
      )}
    </Field>
  );

  const body = () => {
    const credentials = Object.fromEntries(Object.entries(secrets).filter(([, v]) => v));
    if (baseUrl) credentials.baseUrl = baseUrl;
    const settings: Record<string, unknown> = { ...settings0 };
    if (baseUrl) settings.baseUrl = baseUrl;
    else delete settings.baseUrl;
    if (useBatch) {
      const allowed = ['driver', ...DRIVER_FIELDS[driver].settings.map(([k]) => k), 'timezone', 'vertical', 'maxFilesPerRun'];
      settings.batch = Object.fromEntries(Object.entries(batch).filter(([k, v]) => allowed.includes(k) && v !== '' && v !== undefined));
    } else delete settings.batch;
    if (useMqtt) {
      settings.mqtt = {
        ...(settings0.mqtt ?? {}),
        url: mqtt.url,
        topics: mqtt.topics.split(/[,\s]+/).filter(Boolean),
        ...(mqtt.deviceIdTopicLevel !== '' ? { deviceIdTopicLevel: Number(mqtt.deviceIdTopicLevel) } : {}),
      };
      const m = settings.mqtt as Record<string, unknown>;
      if (mqtt.deviceIdTopicLevel === '') delete m.deviceIdTopicLevel;
      if (mqtt.clientId.trim()) {
        m.clientId = mqtt.clientId.trim();
        // GroupLink: sessão persistente, para o broker guardar as mensagens enquanto o SigmaPi atualiza.
        if (isGroupLink) m.clean = false;
      } else {
        delete m.clientId;
        delete m.clean;
      }
    } else delete settings.mqtt;
    if (isTim) {
      const list = (v: string) => v.split(/[,;\n]+/).map((x) => x.trim()).filter(Boolean);
      settings.filters = { units: list(tim.units) };
      const limits = { ...(settings0.limits ?? {}) };
      if (tim.pollIntervalMinutes) limits.pollIntervalMinutes = Math.max(5, Number(tim.pollIntervalMinutes));
      else delete limits.pollIntervalMinutes;
      settings.limits = limits;
      settings.alarmSeverity = { reverse_flow: tim.reverse_flow, consumption_over_limit: tim.consumption_over_limit, other: tim.other };
      for (const k of ADVANCED_KEYS) delete settings[k];
      if (advanced.trim()) Object.assign(settings, JSON.parse(advanced));
      delete settings.batch;
      if (useMqtt) settings.mqtt = { ...SPC_MQTT, ...(settings0.mqtt ?? {}) };
      else delete settings.mqtt;
    }
    if (isMetam) {
      const ids = (v: string) => v.split(/[,;\s]+/).map(Number).filter((n) => Number.isInteger(n) && n > 0);
      settings.filters = { locations: ids(metam.locations), clients: ids(metam.clients) };
      const limits = { ...(settings0.limits ?? {}) };
      if (metam.pollIntervalMinutes) limits.pollIntervalMinutes = Math.max(2, Number(metam.pollIntervalMinutes));
      else delete limits.pollIntervalMinutes;
      if (metam.configRefreshHours) limits.configRefreshHours = Math.max(1, Number(metam.configRefreshHours));
      else delete limits.configRefreshHours;
      settings.limits = limits;
      settings.importAlerts = metam.importAlerts;
      settings.reservoirs = { sync: metam.reservoirsSync, autoCreate: metam.reservoirsCreate };
      if (metam.backfillDays !== '') settings.backfillDays = Math.min(30, Math.max(0, Number(metam.backfillDays)));
      else delete settings.backfillDays;
      delete settings.batch;
      delete settings.mqtt;
    }
    if (isAcquax) {
      settings.reservoirs = { enabled: acquaxReservoirs };
      settings.meters = { condominiumIds: acquaxCondos };
      delete settings.batch;
      delete settings.mqtt;
    }
    return {
      ...(conn.id ? {} : { providerCode }),
      name,
      enabled,
      settings,
      ...(Object.keys(credentials).length ? { credentials } : {}),
      ...(webhookSecret ? { webhookSecret } : {}),
    };
  };
  const done = (m: string) => {
    void qc.invalidateQueries({ queryKey: ['connections'] });
    toast(m);
    onClose();
  };
  const save = useMutation({
    mutationFn: () => {
      if (isTim && advanced.trim()) {
        try {
          const parsed = JSON.parse(advanced);
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('precisa ser um objeto { ... }');
          setAdvancedError('');
        } catch (e) {
          setAdvancedError(`JSON inválido: ${(e as Error).message}`);
          return Promise.reject(new Error('Ajustes avançados com JSON inválido'));
        }
      }
      return conn.id ? api.patch(`/admin/connections/${conn.id}`, body()) : api.post('/admin/connections', body());
    },
    onSuccess: () => done(conn.id ? 'Conexão atualizada' : 'Conexão criada'),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const del = useMutation({ mutationFn: () => api.del(`/admin/connections/${conn.id}`), onSuccess: () => done('Conexão excluída') });
  return (
    <Modal
      title={conn.id ? 'Editar conexão' : 'Nova conexão'}
      open
      onClose={onClose}
      wide
      footer={
        <>
          {conn.id && (
            <button className="btn btn-danger mr-auto" onClick={() => confirm('Excluir esta conexão? Os dispositivos e leituras dela também serão apagados.') && del.mutate()}>
              <Trash2 size={14} /> Excluir
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!name || save.isPending} onClick={() => save.mutate()}>
            Salvar
          </button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        {!conn.id && (
          <Field label="Provedor">
            <select className="input" value={providerCode} onChange={(e) => (e.target.value === GENERIC_CODE ? onGeneric() : setProvider(e.target.value))}>
              {providers.map((p) => (
                <option key={p.code} value={p.code}>
                  {p.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Nome da conexão" hint="Ex.: GroupLink - Condomínio Central">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      </div>
      <p className="mb-4 rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-2">Credenciais ficam guardadas só no servidor e nunca são exibidas de volta. Use credenciais de leitura sempre que possível.</p>

      {isTim && (
        <>
          <Section title="SPC Manager (TIM): acesso à API" on>
            <p className="mb-3 text-xs text-ink-2">
              Crie a chave em Administração → Integrações na SPC Manager e cole aqui. A planta, o bloco ou a instalação que o SigmaPi enxerga são os do escopo escolhido ao criar a chave. O SigmaPi só faz consultas, com intervalo mínimo entre coletas, porque os dados são de produção. Se a chave for revogada lá, a coleta para e o erro aparece nesta tela.
            </p>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              {secret('apiToken', 'Chave da API (SPC Manager)')}
              <Field label="URL base da API" hint="Deixe em branco para usar o endereço padrão.">
                <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://spc-api.nouvenn.com/external-integration/api/v1" />
              </Field>
              <Field label="Unidades consumidoras (filtro)" hint="Códigos (CodInstalacao) separados por vírgula. Em branco = todas do escopo da chave.">
                <input className="input" value={tim.units} onChange={(e) => setTim((t) => ({ ...t, units: e.target.value }))} />
              </Field>
              <Field label="Intervalo entre consultas à API (minutos)" hint="Padrão 15. Com o MQTT ligado, 60 já basta.">
                <input className="input" type="number" min={5} value={tim.pollIntervalMinutes} placeholder="15" onChange={(e) => setTim((t) => ({ ...t, pollIntervalMinutes: e.target.value }))} />
              </Field>
            </div>
          </Section>
          <Section title="Tempo real: MQTT da SPC Manager" on={useMqtt} setOn={setUseMqtt}>
            <p className="mb-3 text-xs text-ink-2">
              A SPC Manager publica cada leitura no momento em que ela chega. Crie as credenciais em Administração → Integrações → aba Integração customizada e cole o usuário e a senha. Broker, porta 8883 com TLS e tópico já vêm preenchidos. Cada cliente só pode ter uma integração MQTT. A API continua sendo consultada para alarmes, saúde e para completar o que o MQTT não trouxer.
            </p>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              {secret('mqttUsername', 'Usuário MQTT (username)')}
              {secret('mqttPassword', 'Senha MQTT (password)')}
            </div>
          </Section>
          <Section title="Criticidade dos alarmes da SPC Manager" on>
            <p className="mb-3 text-xs text-ink-2">A SPC Manager não define criticidade: ela é escolhida aqui e vale para os alertas abertos a partir dos alarmes dela.</p>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
              {(
                [
                  ['reverse_flow', 'Fluxo reverso'],
                  ['consumption_over_limit', 'Consumo acima do limite (diário ou mensal)'],
                  ['other', 'Outros alarmes'],
                ] as const
              ).map(([k, label]) => (
                <Field key={k} label={label}>
                  <select className="input" value={tim[k]} onChange={(e) => setTim((t) => ({ ...t, [k]: e.target.value }))}>
                    <option value="info">Informativo</option>
                    <option value="warning">Atenção</option>
                    <option value="critical">Crítico</option>
                  </select>
                </Field>
              ))}
            </div>
          </Section>
          <Section title="Ajustes avançados do formato da API" on={false} defaultOpen={!!advanced}>
            <p className="mb-2 text-xs text-ink-2">
              Só se a SPC Manager mudar o formato da API: caminhos (endpoints), corpo da consulta (request), autenticação (auth) e nomes dos campos (fields). Em branco usa o padrão da documentação.
            </p>
            <textarea
              className="input h-40 font-mono text-xs"
              value={advanced}
              placeholder={'{\n  "endpoints": { "detail": "/measurement-detail" },\n  "auth": { "header": "X-Api-Key", "scheme": "" }\n}'}
              onChange={(e) => setAdvanced(e.target.value)}
            />
            {advancedError && <div className="mb-3 mt-1 text-xs text-critical">{advancedError}</div>}
            <div className="h-4" />
          </Section>
        </>
      )}

      {isMetam && (
        <Section title="Metam: acesso à plataforma" on>
          <p className="mb-3 text-xs text-ink-2">
            Use o e-mail e a senha de um usuário da plataforma Metam (o mesmo login do painel ou do app). De preferência, peça à Metam um usuário só de consulta para a integração. O SigmaPi só lê os dados, nunca altera nada na Metam: a cada coleta lista os locais, busca as leituras dos que enviaram algo novo, o estado dos relés (bomba), o supervisório e os alertas. Cada sensor de nível vira um dispositivo, ligado sozinho ao reservatório do supervisório.
          </p>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            {secret('username', 'E-mail do usuário Metam')}
            {secret('password', 'Senha')}
            <Field label="URL base da API" hint="Deixe em branco para usar o endereço padrão.">
              <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://backend.metam.com.br/api" />
            </Field>
            <Field label="Intervalo entre coletas (minutos)" hint="Padrão 5.">
              <input className="input" type="number" min={2} value={metam.pollIntervalMinutes} placeholder="5" onChange={(e) => setMetam((m) => ({ ...m, pollIntervalMinutes: e.target.value }))} />
            </Field>
            <Field label="Só estes locais (opcional)" hint="IDs dos locais de instalação na Metam, separados por vírgula. Em branco = todos.">
              <input className="input" value={metam.locations} onChange={(e) => setMetam((m) => ({ ...m, locations: e.target.value }))} />
            </Field>
            <Field label="Só estes clientes (opcional)" hint="IDs dos clientes na Metam, separados por vírgula. Em branco = todos.">
              <input className="input" value={metam.clients} onChange={(e) => setMetam((m) => ({ ...m, clients: e.target.value }))} />
            </Field>
            <Field label="Importar os alertas da Metam" hint="Os normalizados na Metam são encerrados aqui também.">
              <Toggle checked={metam.importAlerts} onChange={(v) => setMetam((m) => ({ ...m, importAlerts: v }))} />
            </Field>
            <Field label="Dias de histórico na primeira coleta" hint="Padrão 3. Traz os envios anteriores, um dia por chamada. 0 = não traz.">
              <input className="input" type="number" min={0} max={30} value={metam.backfillDays} placeholder="3" onChange={(e) => setMetam((m) => ({ ...m, backfillDays: e.target.value }))} />
            </Field>
          </div>
          <div className="mt-2 mb-1 text-xs font-semibold uppercase tracking-wide text-ink-3">Reservatórios do supervisório</div>
          <p className="mb-3 text-xs text-ink-2">
            Cada widget de reservatório do supervisório da Metam traz a capacidade, a altura, as faixas (crítico, baixo, alto, transbordo), a tendência e o consumo do dia pelo nível.
          </p>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            <Field label="Criar os reservatórios da Metam" hint="Cria aqui os que existem na Metam e ainda não foram cadastrados.">
              <Toggle checked={metam.reservoirsCreate} onChange={(v) => setMetam((m) => ({ ...m, reservoirsCreate: v }))} />
            </Field>
            <Field label="Seguir o cadastro da Metam" hint="Atualiza capacidade, altura e faixas. Cada reservatório pode desligar isso nos próprios ajustes.">
              <Toggle checked={metam.reservoirsSync} onChange={(v) => setMetam((m) => ({ ...m, reservoirsSync: v }))} />
            </Field>
            <Field label="Reler cadastros a cada (horas)" hint="Equipamento, entradas e regras de alerta. Padrão 6.">
              <input className="input" type="number" min={1} value={metam.configRefreshHours} placeholder="6" onChange={(e) => setMetam((m) => ({ ...m, configRefreshHours: e.target.value }))} />
            </Field>
          </div>
        </Section>
      )}

      {isAcquax && (
        <Section title="AcquaX Control: envio dos dados" on>
          <p className="mb-3 text-xs text-ink-2">
            Aqui o SigmaPi envia, não coleta. Crie a chave no AcquaX em API (Gerenciador de API) com as permissões Reservatórios → Criação e Leituras → Criação e cole abaixo. O nível de cada reservatório vai em metros a cada 5 minutos, com temperatura, bateria e sinal quando o sensor informa. O reservatório é encontrado no AcquaX pelo nome, então os nomes precisam ser iguais nos dois sistemas.
          </p>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            {secret('apiKey', 'Chave da API do AcquaX (ak_...)')}
            <Field label="URL base da API" hint="Deixe em branco para usar o endereço padrão.">
              <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://www.acquaxcontrol.com.br/api/v1" />
            </Field>
            <Field label="Enviar o nível dos reservatórios" hint="A cada 5 minutos, só o que chegou desde o último envio.">
              <Toggle checked={acquaxReservoirs} onChange={setAcquaxReservoirs} />
            </Field>
          </div>
          <div className="mt-2 mb-1 text-xs font-semibold uppercase tracking-wide text-ink-3">Medidores (7h e 19h)</div>
          <p className="mb-3 text-xs text-ink-2">
            O AcquaX recebe a leitura acumulada (totalizador) de cada hora, e os alertas vão na hora, junto com a última leitura. Ligue um condomínio só depois de conferir que as leituras dele batem com as dos moradores. O medidor é encontrado no AcquaX pelo número de série (GL Id ou Registro/Chassi). Medidores de energia não vão.
          </p>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            {(condos ?? []).map((c) => (
              <Field key={c.id} label={c.name}>
                <Toggle
                  checked={acquaxCondos.includes(c.id)}
                  onChange={(v) => setAcquaxCondos((list) => (v ? [...list.filter((x) => x !== c.id), c.id] : list.filter((x) => x !== c.id)))}
                />
              </Field>
            ))}
            {!condos?.length && <div className="text-xs text-ink-3">Nenhum condomínio cadastrado.</div>}
          </div>
        </Section>
      )}

      {!isTim && !isMetam && !isAcquax && (
        <>
      <Section title="Batch: arquivos num bucket (GroupLink)" on={useBatch} setOn={setUseBatch}>
        <Field label="Destino">
          <select className="input" value={driver} onChange={(e) => setBatch((b) => ({ ...b, driver: e.target.value }))}>
            <option value="s3">AWS S3 (ou compatível)</option>
            <option value="azure">Azure Blob</option>
            <option value="gcs">Google Cloud Storage</option>
            <option value="local">Pasta local (testes)</option>
          </select>
        </Field>
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
          {DRIVER_FIELDS[driver].settings.map(([k, label]) => (
            <Field key={k} label={label}>
              <input className="input" value={batch[k] ?? ''} onChange={(e) => setBatch((b) => ({ ...b, [k]: e.target.value }))} />
            </Field>
          ))}
          {DRIVER_FIELDS[driver].secrets.map(([k, label]) => secret(k, label, k === 'credentialsJson'))}
          <Field label="Tipo de medição">
            <select className="input" value={batch.vertical ?? ''} onChange={(e) => setBatch((b) => ({ ...b, vertical: e.target.value }))}>
              <option value="">Água e gás (padrão)</option>
              <option value="water_gas">Água e gás</option>
              <option value="energy">Energia</option>
            </select>
          </Field>
          <Field label="Fuso das datas dos arquivos">
            <input className="input" value={batch.timezone ?? ''} placeholder="America/Sao_Paulo" onChange={(e) => setBatch((b) => ({ ...b, timezone: e.target.value }))} />
          </Field>
        </div>
      </Section>

      <Section title="MQTT: mensagens em tempo real" on={useMqtt} setOn={setUseMqtt}>
        {isGroupLink && (
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-2">
            <span>A GroupLink autentica pelo certificado instalado no servidor (deploy/mqtt-certificado.sh), sem usuário e senha.</span>
            <button
              type="button"
              className="btn"
              onClick={() =>
                setMqtt((m) => ({
                  ...m,
                  url: GROUPLINK_MQTT_URL,
                  topics: m.topics || 'message/',
                  clientId: m.clientId || `sigmapi-${(m.topics.split('/').filter(Boolean).pop() ?? 'grouplink').replace(/[^\w-]/g, '')}`,
                }))
              }
            >
              Usar o broker da GroupLink
            </button>
          </div>
        )}
        <Field label="Endereço do broker">
          <input className="input" value={mqtt.url} placeholder="mqtts://broker:8883" onChange={(e) => setMqtt((m) => ({ ...m, url: e.target.value }))} />
        </Field>
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
          <Field label="Tópicos" hint={isGroupLink ? 'O que a GroupLink informou. Ex.: message/v2/hrm' : 'Separe por vírgula. Ex.: grouplink/#'}>
            <input className="input" value={mqtt.topics} onChange={(e) => setMqtt((m) => ({ ...m, topics: e.target.value }))} />
          </Field>
          <Field label="ID do cliente (opcional)" hint="Fixo para o broker guardar as mensagens enquanto o SigmaPi atualiza.">
            <input className="input" value={mqtt.clientId} placeholder="sigmapi-hrm" onChange={(e) => setMqtt((m) => ({ ...m, clientId: e.target.value }))} />
          </Field>
          <Field label="Posição do ID no tópico (opcional)" hint="Ex.: 2 para grouplink/devices/<id>/data">
            <input className="input" value={mqtt.deviceIdTopicLevel} onChange={(e) => setMqtt((m) => ({ ...m, deviceIdTopicLevel: e.target.value }))} />
          </Field>
          {secret('mqttUsername', 'Usuário do MQTT')}
          {secret('mqttPassword', 'Senha do MQTT')}
        </div>
      </Section>

      <Section title="API HTTP do provedor e webhook" on defaultOpen={!useBatch && !useMqtt}>
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
          {secret('apiToken', 'Token da API')}
          <Field label="URL base da API (opcional)">
            <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.provedor.com" />
          </Field>
        </div>
        <Field label="Segredo do webhook (opcional)" hint="Valida que os dados recebidos vieram mesmo do provedor.">
          <input className="input" type="password" value={webhookSecret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
        </Field>
      </Section>
        </>
      )}

      <Field label="Conexão ativa">
        <Toggle checked={enabled} onChange={setEnabled} />
      </Field>
    </Modal>
  );
}

function Section({ title, on, setOn, defaultOpen, children }: { title: string; on: boolean; setOn?: (v: boolean) => void; defaultOpen?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(setOn ? on : (defaultOpen ?? true));
  const expanded = setOn ? on : open;
  return (
    <div className="mb-4 rounded-xl border border-line">
      <div className="flex cursor-pointer items-center justify-between px-4 py-3" onClick={() => (setOn ? setOn(!on) : setOpen(!open))}>
        <span className="text-sm font-medium">{title}</span>
        {setOn ? <Toggle checked={on} onChange={setOn} /> : <span className="text-xs text-ink-3">{open ? 'ocultar' : 'mostrar'}</span>}
      </div>
      {expanded && <div className="border-t border-line px-4 pt-4">{children}</div>}
    </div>
  );
}

interface BatchFile {
  id: string;
  fileKey: string;
  kind: string;
  rows: number;
  readingsInserted: number;
  alarms: number;
  error: string | null;
  processedAt: string;
}

function BatchFiles({ conn, onClose }: { conn: Connection; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const { data, isLoading } = useQuery({ queryKey: ['batch-files', conn.id], queryFn: () => api.get<BatchFile[]>(`/admin/connections/${conn.id}/batch/files`) });
  const forget = useMutation({
    mutationFn: (fileId: string) => api.del(`/admin/connections/${conn.id}/batch/files/${fileId}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['batch-files', conn.id] });
      toast('O arquivo será importado de novo na próxima rodada');
    },
  });
  return (
    <Modal title={`Arquivos importados · ${conn.name}`} open onClose={onClose} wide>
      {isLoading ? (
        <Spinner />
      ) : !data?.length ? (
        <Empty title="Nenhum arquivo processado ainda" />
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Arquivo</th>
              <th>Tipo</th>
              <th className="text-right">Linhas</th>
              <th className="text-right">Leituras</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {data.map((f) => (
              <tr key={f.id}>
                <td className="max-w-[240px]">
                  <div className="truncate font-mono text-xs" title={f.fileKey}>
                    {f.fileKey}
                  </div>
                  <div className="text-[11px] text-ink-3">{dateTime(f.processedAt)}</div>
                  {f.error && <div className="text-xs text-critical">{f.error}</div>}
                </td>
                <td>
                  <Tag>{f.kind}</Tag>
                </td>
                <td className="tabular text-right">{f.rows}</td>
                <td className="tabular text-right">
                  {f.readingsInserted}
                  {f.alarms ? <div className="text-[11px] text-ink-3">{f.alarms} alarmes</div> : null}
                </td>
                <td className="text-right">
                  <button className="btn h-7 px-2 text-xs" onClick={() => forget.mutate(f.id)} title="Importar de novo">
                    <RefreshCw size={12} /> Reimportar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}

function ImportReadings({ conn, onClose }: { conn: Connection; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [parsed, setParsed] = useState<ReturnType<typeof parseReadingsCsv> | null>(null);
  const send = useMutation({
    mutationFn: () => api.post<{ received: number; inserted: number }>(`/admin/connections/${conn.id}/readings`, { readings: parsed!.readings.slice(0, 5000) }),
    onSuccess: (r) => {
      toast(`${r.inserted} de ${r.received} leituras importadas`);
      void qc.invalidateQueries();
      onClose();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  return (
    <Modal
      title={`Importar leituras · ${conn.name}`}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!parsed?.readings.length || send.isPending} onClick={() => send.mutate()}>
            Importar {parsed?.readings.length ? `${Math.min(5000, parsed.readings.length)} leituras` : ''}
          </button>
        </>
      }
    >
      <p className="mb-3 text-sm text-ink-2">
        Para leituras de campo ou histórico. Use um CSV com as colunas <code className="text-xs">dispositivo; data_hora; metrica; valor; unidade</code>. Dispositivos novos são criados automaticamente.
      </p>
      <pre className="mb-4 rounded-lg bg-surface-2 p-3 text-xs text-ink-2">{'dispositivo;data_hora;metrica;valor;unidade\nHD-000123;09/12/2026 08:00;volume;1534,27;m3\nRES-01;09/12/2026 08:00;level_percent;72,5;%'}</pre>
      <input
        type="file"
        accept=".csv,text/csv"
        className="input"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          if (file) setParsed(parseReadingsCsv(await file.text()));
        }}
      />
      {parsed && (
        <div className="mt-3 text-sm">
          <div className="text-good-ink">{parsed.readings.length} leituras válidas</div>
          {parsed.errors.length > 0 && (
            <div className="mt-1 text-critical">
              {parsed.errors.length} linhas ignoradas. {parsed.errors.slice(0, 3).join('; ')}
            </div>
          )}
          {parsed.readings.length > 5000 && <div className="mt-1 text-warning">Serão enviadas as primeiras 5.000 linhas por vez.</div>}
        </div>
      )}
    </Modal>
  );
}

interface MqttStatus {
  connectionId: string;
  connected: boolean;
  clientId?: string;
  cleanSession?: boolean;
  messages?: number;
  lastMessageAt?: string | null;
  lastTopic?: string | null;
  connectedAt?: string | null;
  subscribedAt?: string | null;
  suback?: { topic: string; qos: number }[];
  refusedTopics?: string[];
  reconnects?: number;
}

/** Horário com fuso, para informar ao provedor (ex.: "21/12/2026 12:40:05 (UTC-3)"). */
function withZone(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  const off = -d.getTimezoneOffset() / 60;
  return `${d.toLocaleString('pt-BR')} (UTC${off >= 0 ? '+' : ''}${off})`;
}

function MqttDetails({ s }: { s: MqttStatus }) {
  if (!s.clientId) return null;
  const rows: [string, string][] = [
    ['clientId', s.clientId],
    ['Sessão', s.cleanSession === false ? 'persistente (clean session = false)' : 'limpa (clean session = true)'],
    ['Conectado em', withZone(s.connectedAt)],
    ['Assinatura (SUBACK) em', withZone(s.subscribedAt)],
    ['SUBACK', s.suback?.length ? s.suback.map((g) => `${g.topic} → ${g.qos === 128 ? '128 (recusado)' : `QoS ${g.qos}`}`).join(' · ') : '—'],
    ['Mensagens recebidas', `${s.messages ?? 0}${s.lastMessageAt ? `, última ${withZone(s.lastMessageAt)}${s.lastTopic ? ` em ${s.lastTopic}` : ''}` : ''}`],
    ['Reconexões', String(s.reconnects ?? 0)],
  ];
  return (
    <details className="mt-3 rounded-lg bg-surface-2 px-3 py-2 text-xs">
      <summary className="cursor-pointer font-medium text-ink-2">Detalhes do MQTT (para o suporte do provedor)</summary>
      <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-ink-3">{k}</dt>
            <dd className="break-all font-mono text-ink">{v}</dd>
          </div>
        ))}
      </dl>
    </details>
  );
}
