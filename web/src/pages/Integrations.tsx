import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, CircleCheck, Copy, Pencil, Plug, Plus, RefreshCw, Trash2, Upload, Zap } from 'lucide-react';
import { useState } from 'react';
import { Empty, Field, Modal, PageHeader, Spinner, Tag, Toggle, useToast } from '../components/ui';
import { api } from '../lib/api';
import { parseReadingsCsv } from '../lib/csv';
import { ago } from '../lib/format';
import { useConnections, useDevices } from '../lib/queries';
import type { Connection, ProviderInfo } from '../lib/types';

export function IntegrationsPage() {
  const { data: conns, isLoading } = useConnections();
  const { data: providers } = useQuery({ queryKey: ['providers'], queryFn: () => api.get<ProviderInfo[]>('/admin/providers') });
  const { data: devices } = useDevices();
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<Partial<Connection> | null>(null);
  const [importing, setImporting] = useState<Connection | null>(null);
  const providerName = new Map((providers ?? []).map((p) => [p.code, p.name]));

  const test = useMutation({
    mutationFn: (id: string) => api.post<{ ok: boolean }>(`/admin/connections/${id}/test`),
    onSuccess: () => toast('Conexão OK: o provedor respondeu'),
    onError: (e) => toast(`Falha no teste: ${(e as Error).message}`, 'error'),
  });
  const sync = useMutation({
    mutationFn: (id: string) => api.post<{ devices: number; readings: number }>(`/admin/connections/${id}/sync`),
    onSuccess: (r) => {
      toast(`Sincronizado: ${r.devices} dispositivos, ${r.readings} leituras novas`);
      void qc.invalidateQueries({ queryKey: ['connections'] });
      void qc.invalidateQueries({ queryKey: ['devices'] });
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  const webhookUrl = (id: string) => `${window.location.origin}/api/integrations/webhooks/${id}`;

  return (
    <>
      <PageHeader
        title="Integrações"
        subtitle="Contas dos provedores de telemetria. Cada conexão recebe dados por webhook (o provedor envia) e/ou por coleta automática a cada minuto."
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
            Comece pela GroupLink: crie a conexão com o token da conta e configure o webhook no painel deles.
          </Empty>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {conns.map((c) => {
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
                    <div className="mt-0.5 text-xs text-ink-3">{providerName.get(c.providerCode) ?? c.providerCode}</div>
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
                <div className="mt-4 flex flex-wrap gap-2">
                  <button className="btn" disabled={test.isPending} onClick={() => test.mutate(c.id)}>
                    <Zap size={14} /> Testar conexão
                  </button>
                  <button className="btn" disabled={sync.isPending} onClick={() => sync.mutate(c.id)}>
                    <RefreshCw size={14} className={sync.isPending && sync.variables === c.id ? 'animate-spin' : ''} /> Sincronizar agora
                  </button>
                  <button className="btn" onClick={() => setImporting(c)}>
                    <Upload size={14} /> Importar planilha
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
      {editing && <ConnectionForm conn={editing} providers={providers ?? []} onClose={() => setEditing(null)} />}
      {importing && <ImportReadings conn={importing} onClose={() => setImporting(null)} />}
    </>
  );
}

function ConnectionForm({ conn, providers, onClose }: { conn: Partial<Connection>; providers: ProviderInfo[]; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [providerCode, setProvider] = useState(conn.providerCode ?? providers[0]?.code ?? 'grouplink');
  const [name, setName] = useState(conn.name ?? '');
  const [enabled, setEnabled] = useState(conn.enabled ?? true);
  const [apiToken, setToken] = useState('');
  const [baseUrl, setBaseUrl] = useState(String(conn.settings?.baseUrl ?? ''));
  const [webhookSecret, setSecret] = useState('');
  const body = () => {
    const credentials: Record<string, string> = {};
    if (apiToken) credentials.apiToken = apiToken;
    if (baseUrl) credentials.baseUrl = baseUrl;
    return {
      ...(conn.id ? {} : { providerCode }),
      name,
      enabled,
      ...(Object.keys(credentials).length ? { credentials } : {}),
      ...(baseUrl ? { settings: { ...(conn.settings ?? {}), baseUrl } } : {}),
      ...(webhookSecret ? { webhookSecret } : {}),
    };
  };
  const done = (m: string) => {
    void qc.invalidateQueries({ queryKey: ['connections'] });
    toast(m);
    onClose();
  };
  const save = useMutation({
    mutationFn: () => (conn.id ? api.patch(`/admin/connections/${conn.id}`, body()) : api.post('/admin/connections', body())),
    onSuccess: () => done(conn.id ? 'Conexão atualizada' : 'Conexão criada'),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const del = useMutation({ mutationFn: () => api.del(`/admin/connections/${conn.id}`), onSuccess: () => done('Conexão excluída') });
  return (
    <Modal
      title={conn.id ? 'Editar conexão' : 'Nova conexão'}
      open
      onClose={onClose}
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
      {!conn.id && (
        <Field label="Provedor">
          <select className="input" value={providerCode} onChange={(e) => setProvider(e.target.value)}>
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
      <Field label="Token da API do provedor" hint={conn.id ? 'Deixe em branco para manter o atual. Credenciais nunca são exibidas.' : 'Fica guardado no servidor e nunca é exibido.'}>
        <input className="input" type="password" value={apiToken} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
      </Field>
      <Field label="URL base da API (opcional)" hint="Só se o provedor indicar um endereço diferente do padrão.">
        <input className="input" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://api.provedor.com" />
      </Field>
      <Field label="Segredo do webhook (opcional)" hint="Valida que os dados recebidos vieram mesmo do provedor.">
        <input className="input" type="password" value={webhookSecret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
      </Field>
      <Field label="Ativa">
        <Toggle checked={enabled} onChange={setEnabled} />
      </Field>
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
