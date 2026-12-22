import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Copy, Inbox, KeyRound, Search, Trash2, Upload } from 'lucide-react';
import { useState } from 'react';
import { api } from '../../lib/api';
import { cleanMap, ConnectorMap, ConnectorSource, ConnectorTemplate, EMPTY_MAP, GENERIC_CODE, PreviewResponse, randomSecret, sheetToObjects, SOURCE_LABEL, sourceOf } from '../../lib/connector';
import { ago } from '../../lib/format';
import { readSheet } from '../../lib/sheet';
import type { Connection } from '../../lib/types';
import { Field, Modal, Segmented, Toggle, useToast } from '../ui';
import { MappingEditor } from './MappingEditor';

type Driver = 's3' | 'azure' | 'gcs';
const FILE_FIELDS: Record<Driver, { settings: [string, string][]; secrets: [string, string][] }> = {
  s3: { settings: [['bucket', 'Bucket'], ['region', 'Região (ex.: sa-east-1)'], ['endpoint', 'Endpoint (se não for AWS)'], ['prefix', 'Pasta']], secrets: [['accessKeyId', 'Access Key ID'], ['secretAccessKey', 'Secret Access Key']] },
  azure: { settings: [['accountUrl', 'URL da conta (https://<conta>.blob.core.windows.net)'], ['bucket', 'Container'], ['prefix', 'Pasta']], secrets: [['tenantId', 'Tenant ID'], ['clientId', 'Client ID'], ['clientSecret', 'Client Secret']] },
  gcs: { settings: [['bucket', 'Bucket'], ['prefix', 'Pasta']], secrets: [['projectId', 'Project ID'], ['credentialsJson', 'JSON da conta de serviço']] },
};

const AUTH_LABEL: Record<string, string> = {
  none: 'Sem autenticação',
  bearer: 'Token (Authorization: Bearer)',
  header: 'Chave num cabeçalho',
  query: 'Chave no endereço',
  basic: 'Usuário e senha (Basic)',
  login: 'Login que devolve um token',
  oauth2: 'OAuth 2 (client credentials)',
};

interface LastMessage {
  at: string;
  source: string;
  topic?: string;
  payload: unknown;
  readings: number;
  warnings: string[];
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="mb-6">
      <h4 className="mb-3 flex items-center gap-2 text-sm font-semibold">
        <span className="flex h-5 w-5 items-center justify-center rounded-full bg-accent-soft text-xs text-accent">{n}</span>
        {title}
      </h4>
      {children}
    </section>
  );
}

export function useConnectorTemplates() {
  return useQuery({ queryKey: ['connector-templates'], queryFn: () => api.get<ConnectorTemplate[]>('/admin/connectors/templates'), staleTime: Infinity });
}

/** Liga uma marca ou sistema novo sem programar: origem, exemplo do dado e o que é cada campo. */
export function GenericConnector({ conn, onClose }: { conn: Partial<Connection>; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const s0 = (conn.settings ?? {}) as Record<string, any>;
  const g0 = s0.generic ?? {};
  const { data: templates } = useConnectorTemplates();
  const [name, setName] = useState(conn.name ?? '');
  const [brand, setBrand] = useState<string>(g0.brand ?? '');
  const [template, setTemplate] = useState<string>(g0.template ?? 'livre');
  const [source, setSource] = useState<ConnectorSource>(sourceOf(s0));
  const [enabled, setEnabled] = useState(conn.enabled ?? true);
  const [map, setMap] = useState<ConnectorMap>(g0.map ? { ...g0.map, values: g0.map.values?.length ? g0.map.values : EMPTY_MAP.values } : EMPTY_MAP);
  const [timezone, setTimezone] = useState<string>(g0.timezone ?? '');
  const [offline, setOffline] = useState(String(Math.round((s0.offlineAfterMinutes ?? 1560) / 60)));
  const [secrets, setSecrets] = useState<Record<string, string>>({});
  const http0 = g0.http ?? {};
  const [baseUrl, setBaseUrl] = useState<string>(s0.baseUrl ?? '');
  const [auth, setAuth] = useState<Record<string, string>>({ type: 'none', ...(http0.auth ?? {}) });
  const [req, setReq] = useState<Record<string, string>>({ method: 'GET', path: '', ...(http0.readings ?? {}) });
  const [dev, setDev] = useState<Record<string, string>>({ method: 'GET', path: '', ...(http0.devices ?? {}) });
  const [deviceIds, setDeviceIds] = useState<string>((http0.deviceIds ?? []).join('\n'));
  const [poll, setPoll] = useState(String(s0.limits?.pollIntervalMinutes ?? 30));
  const [backfill, setBackfill] = useState(String(Math.round((http0.initialBackfillHours ?? 72) / 24)));
  const [webhook, setWebhook] = useState<{ auth: string; header?: string }>(g0.webhook ?? { auth: 'header' });
  const [secret, setSecret] = useState(conn.id ? '' : randomSecret());
  const [mqtt, setMqtt] = useState({ url: String(s0.mqtt?.url ?? ''), topics: ((s0.mqtt?.topics ?? []) as string[]).join('\n'), clientId: String(s0.mqtt?.clientId ?? ''), keep: s0.mqtt?.clean === false });
  const [batch, setBatch] = useState<Record<string, string>>({ driver: 's3', ...(s0.batch ?? {}) });
  const [sample, setSample] = useState<unknown>(undefined);
  const [sampleText, setSampleText] = useState('');
  const [sampleTopic, setSampleTopic] = useState<string>();
  const [sampleDevice, setSampleDevice] = useState<string>();
  const [created, setCreated] = useState<{ id: string } | null>(null);

  const tpl = templates?.find((t) => t.code === template);
  const sources = tpl?.sources ?? (Object.keys(SOURCE_LABEL) as ConnectorSource[]);
  const perDevice = /\{\{\s*dispositivo/i.test(`${req.path} ${req.body ?? ''}`);
  const driver = (batch.driver ?? 's3') as Driver;
  const mapped = !!map.deviceId || map.values.some((v) => v.path);

  const useSample = (data: unknown, suggested?: ConnectorMap, extra: { topic?: string; deviceId?: string } = {}) => {
    setSample(data);
    setSampleTopic(extra.topic);
    setSampleDevice(extra.deviceId);
    setSampleText(typeof data === 'string' ? data : JSON.stringify(data, null, 2).slice(0, 20_000));
    if (suggested && !mapped) setMap({ ...suggested, values: suggested.values.length ? suggested.values : EMPTY_MAP.values });
  };

  const chooseTemplate = (code: string) => {
    setTemplate(code);
    const t = templates?.find((x) => x.code === code);
    if (!t) return;
    if (!t.sources.includes(source)) setSource(t.sources[0]);
    if (t.config.map) setMap(t.config.map);
    if (t.config.webhook) setWebhook(t.config.webhook);
    if (t.mqttTopics && !mqtt.topics) setMqtt((m) => ({ ...m, topics: t.mqttTopics!.join('\n') }));
    if (t.sample) {
      setSample(t.sample);
      setSampleText(JSON.stringify(t.sample, null, 2));
    }
  };

  const settings = () => {
    const list = (v: string) => v.split(/[\n,;]+/).map((x) => x.trim()).filter(Boolean);
    return {
      ...(source === 'api' ? { baseUrl } : {}),
      generic: {
        brand,
        template,
        timezone,
        map: cleanMap(map),
        ...(source === 'webhook' ? { webhook } : {}),
        ...(source === 'api'
          ? {
              http: {
                auth,
                readings: req,
                ...(perDevice && dev.path ? { devices: dev } : {}),
                ...(perDevice && deviceIds.trim() ? { deviceIds: list(deviceIds) } : {}),
                initialBackfillHours: Number(backfill || 3) * 24,
              },
            }
          : {}),
      },
      ...(source === 'mqtt' ? { mqtt: { url: mqtt.url.trim(), topics: list(mqtt.topics), clientId: mqtt.clientId.trim(), clean: !mqtt.keep } } : {}),
      ...(source === 'file' ? { batch: Object.fromEntries(['driver', ...FILE_FIELDS[driver].settings.map(([k]) => k)].map((k) => [k, batch[k] ?? ''])) } : {}),
      limits: { pollIntervalMinutes: Number(poll || 30) },
      offlineAfterMinutes: Number(offline || 26) * 60,
    };
  };
  const credentials = () => Object.fromEntries(Object.entries(secrets).filter(([, v]) => v));

  const fetchSample = useMutation({
    mutationFn: () => api.post<PreviewResponse & { sample: unknown; deviceId: string | null }>('/admin/connectors/sample', { settings: settings(), credentials: credentials(), connectionId: conn.id }),
    onSuccess: (r) => {
      useSample(r.sample, r.map, { deviceId: r.deviceId ?? undefined });
      toast('A API respondeu. Confira os campos abaixo');
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const suggest = async (data: unknown, extra: { topic?: string } = {}) => {
    try {
      const r = await api.post<PreviewResponse>('/admin/connectors/preview', { sample: data });
      useSample(data, r.map, extra);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };
  const last = useMutation({
    mutationFn: () => api.get<{ message: LastMessage | null }>(`/admin/connectors/${conn.id}/last-message`),
    onSuccess: ({ message }) => {
      if (!message) return toast('Nenhuma mensagem recebida desde a última atualização do sistema', 'info');
      if (message.payload === null) return toast('A última mensagem é grande demais para mostrar aqui', 'info');
      toast(`Mensagem recebida ${ago(message.at)}`);
      void suggest(message.payload, { topic: message.topic });
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  const pasteSample = () => {
    const text = sampleText.trim();
    if (!text) return;
    try {
      void suggest(JSON.parse(text));
    } catch {
      toast('O exemplo não é um JSON válido. Para CSV ou Excel, envie o arquivo', 'error');
    }
  };
  const openFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      if (/\.json$/i.test(file.name)) return void suggest(JSON.parse(await file.text()));
      const rows = sheetToObjects(await readSheet(file)).slice(0, 50);
      if (!rows.length) throw new Error('A planilha está vazia');
      void suggest(rows);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const save = useMutation({
    mutationFn: () => {
      const c = credentials();
      const body = { name, enabled, settings: settings(), ...(Object.keys(c).length ? { credentials: c } : {}), ...(source === 'webhook' && secret ? { webhookSecret: secret } : {}) };
      return conn.id ? api.patch<Connection>(`/admin/connections/${conn.id}`, body) : api.post<Connection>('/admin/connections', { ...body, providerCode: GENERIC_CODE });
    },
    onSuccess: (r) => {
      void qc.invalidateQueries({ queryKey: ['connections'] });
      toast(conn.id ? 'Conexão atualizada' : 'Conexão criada');
      // O segredo só aparece agora: depois de fechar, não é mais mostrado.
      if (source === 'webhook' && secret) setCreated({ id: r.id });
      else onClose();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const del = useMutation({
    mutationFn: () => api.del(`/admin/connections/${conn.id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['connections'] });
      toast('Conexão excluída');
      onClose();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  const secretField = (k: string, label: string, multiline = false) => (
    <Field key={k} label={label} hint={conn.id ? 'Em branco mantém o valor atual.' : undefined}>
      {multiline ? (
        <textarea className="input h-24 font-mono text-xs" value={secrets[k] ?? ''} onChange={(e) => setSecrets((s) => ({ ...s, [k]: e.target.value }))} />
      ) : (
        <input className="input" type="password" autoComplete="off" value={secrets[k] ?? ''} onChange={(e) => setSecrets((s) => ({ ...s, [k]: e.target.value }))} />
      )}
    </Field>
  );

  if (created) return <WebhookData id={created.id} secret={secret} auth={webhook.auth} header={webhook.header} onClose={onClose} />;

  return (
    <Modal
      title={conn.id ? 'Editar conexão' : 'Nova conexão: outra marca ou sistema'}
      open
      onClose={onClose}
      wide="xl"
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
          <button className="btn btn-primary" disabled={name.trim().length < 2 || save.isPending} onClick={() => save.mutate()}>
            Salvar
          </button>
        </>
      }
    >
      <Step n={1} title="Identificação">
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
          <Field label="Nome da conexão">
            <input className="input" value={name} placeholder="Ex.: Hidrômetros Residencial Sul" onChange={(e) => setName(e.target.value)} />
          </Field>
          <Field label="Marca ou sistema (opcional)">
            <input className="input" value={brand} onChange={(e) => setBrand(e.target.value)} />
          </Field>
          <Field label="Ponto de partida">
            <select className="input" value={template} onChange={(e) => chooseTemplate(e.target.value)}>
              {(templates ?? [{ code: 'livre', name: 'Qualquer marca ou sistema' } as ConnectorTemplate]).map((t) => (
                <option key={t.code} value={t.code}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        {tpl && template !== 'livre' && (
          <p className="rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-2">
            {tpl.description}{' '}
            {tpl.documented && (
              <>
                Feito pela{' '}
                <a className="text-accent underline" href={tpl.documented} target="_blank" rel="noreferrer">
                  documentação pública
                </a>
                , ainda sem teste com equipamento real: confira com um exemplo seu.
              </>
            )}
          </p>
        )}
      </Step>

      <Step n={2} title="Como os dados chegam">
        <div className="mb-4 overflow-x-auto">
          <Segmented value={source} onChange={setSource} options={sources.map((x) => ({ value: x, label: SOURCE_LABEL[x] }))} />
        </div>

        {source === 'api' && (
          <>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              <Field label="Endereço da API">
                <input className="input" value={baseUrl} placeholder="https://api.fornecedor.com.br/v1" onChange={(e) => setBaseUrl(e.target.value)} />
              </Field>
              <Field label="Autenticação">
                <select className="input" value={auth.type} onChange={(e) => setAuth((a) => ({ ...a, type: e.target.value }))}>
                  {Object.entries(AUTH_LABEL).map(([k, l]) => (
                    <option key={k} value={k}>
                      {l}
                    </option>
                  ))}
                </select>
              </Field>
              {(auth.type === 'header' || auth.type === 'query') && (
                <Field label={auth.type === 'header' ? 'Nome do cabeçalho' : 'Nome do parâmetro'}>
                  <input className="input" value={auth.name ?? ''} placeholder={auth.type === 'header' ? 'X-Api-Key' : 'api_key'} onChange={(e) => setAuth((a) => ({ ...a, name: e.target.value }))} />
                </Field>
              )}
              {['bearer', 'header', 'query'].includes(auth.type) && secretField('token', 'Token ou chave')}
              {['basic', 'login'].includes(auth.type) && (
                <>
                  {secretField('username', 'Usuário')}
                  {secretField('password', 'Senha')}
                </>
              )}
              {auth.type === 'oauth2' && (
                <>
                  {secretField('clientId', 'Client ID')}
                  {secretField('clientSecret', 'Client Secret')}
                </>
              )}
              {(auth.type === 'login' || auth.type === 'oauth2') && (
                <>
                  <Field label="Caminho que devolve o token">
                    <input className="input" value={auth.tokenUrl ?? ''} placeholder="/auth/login" onChange={(e) => setAuth((a) => ({ ...a, tokenUrl: e.target.value }))} />
                  </Field>
                  <Field label="Campo do token na resposta" hint="Em branco procura os nomes mais comuns.">
                    <input className="input" value={auth.tokenPath ?? ''} placeholder="access_token" onChange={(e) => setAuth((a) => ({ ...a, tokenPath: e.target.value }))} />
                  </Field>
                </>
              )}
              {auth.type === 'login' && (
                <Field label="Corpo do login">
                  <input className="input font-mono text-xs" value={auth.loginBody ?? ''} placeholder={'{"username":"{{usuario}}","password":"{{senha}}"}'} onChange={(e) => setAuth((a) => ({ ...a, loginBody: e.target.value }))} />
                </Field>
              )}
            </div>
            <Field label="Consulta das leituras" hint="Campos trocados na hora: {{inicio|data}}, {{fim|data}}, {{dia|data}}, {{dispositivo}}, {{pagina}}, {{deslocamento}}. Formatos de data: iso, data, data_br, data_hora, data_hora_br, epoch, epoch_ms.">
              <div className="flex gap-2">
                <select className="input w-auto" value={req.method} onChange={(e) => setReq((r) => ({ ...r, method: e.target.value }))}>
                  <option>GET</option>
                  <option>POST</option>
                </select>
                <input className="input font-mono text-xs" value={req.path} placeholder="/leituras?de={{inicio|data}}&ate={{fim|data}}" onChange={(e) => setReq((r) => ({ ...r, path: e.target.value }))} />
              </div>
            </Field>
            {req.method === 'POST' && (
              <Field label="Corpo da consulta (JSON)">
                <textarea className="input h-20 font-mono text-xs" value={req.body ?? ''} placeholder={'{"inicio":"{{inicio|data}}"}'} onChange={(e) => setReq((r) => ({ ...r, body: e.target.value }))} />
              </Field>
            )}
            {perDevice && (
              <div className="mb-4 rounded-lg bg-surface-2 p-3">
                <p className="mb-3 text-xs text-ink-2">A consulta é feita um medidor por vez. Informe de onde vem a lista deles, ou digite os códigos.</p>
                <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                  <Field label="Consulta dos medidores">
                    <input className="input font-mono text-xs" value={dev.path} placeholder="/medidores" onChange={(e) => setDev((d) => ({ ...d, path: e.target.value }))} />
                  </Field>
                  <Field label="Onde fica a lista">
                    <input className="input font-mono text-xs" value={dev.list ?? ''} placeholder="data" onChange={(e) => setDev((d) => ({ ...d, list: e.target.value }))} />
                  </Field>
                  <Field label="Campo do código">
                    <input className="input font-mono text-xs" value={dev.deviceId ?? ''} placeholder="id" onChange={(e) => setDev((d) => ({ ...d, deviceId: e.target.value }))} />
                  </Field>
                </div>
                <Field label="Ou os códigos, um por linha">
                  <textarea className="input h-16 font-mono text-xs" value={deviceIds} onChange={(e) => setDeviceIds(e.target.value)} />
                </Field>
              </div>
            )}
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
              <Field label="Consultar a cada (minutos)" hint="Mínimo 5.">
                <input className="input" type="number" min={5} value={poll} onChange={(e) => setPoll(e.target.value)} />
              </Field>
              <Field label="Dias de histórico na primeira vez">
                <input className="input" type="number" min={1} max={31} value={backfill} onChange={(e) => setBackfill(e.target.value)} />
              </Field>
              <Field label="Campo da próxima página (opcional)" hint="Cursor ou endereço que vem na resposta.">
                <input className="input font-mono text-xs" value={req.nextPath ?? ''} placeholder="links.next" onChange={(e) => setReq((r) => ({ ...r, nextPath: e.target.value }))} />
              </Field>
            </div>
          </>
        )}

        {source === 'webhook' && (
          <>
            <p className="mb-3 text-xs text-ink-2">O fornecedor envia cada leitura para um endereço seu, em JSON. O endereço aparece ao salvar.</p>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              <Field label="Como o fornecedor se identifica">
                <select className="input" value={webhook.auth} onChange={(e) => setWebhook((w) => ({ ...w, auth: e.target.value }))}>
                  <option value="header">Segredo num cabeçalho</option>
                  <option value="url">Segredo no endereço (se ele não aceita cabeçalho)</option>
                  <option value="hmac">Assinatura HMAC-SHA256 do corpo</option>
                </select>
              </Field>
              {webhook.auth !== 'url' && (
                <Field label="Nome do cabeçalho">
                  <input className="input" value={webhook.header ?? ''} placeholder={webhook.auth === 'hmac' ? 'x-signature' : 'x-webhook-token'} onChange={(e) => setWebhook((w) => ({ ...w, header: e.target.value }))} />
                </Field>
              )}
              <Field label="Segredo" hint={conn.id ? 'Em branco mantém o atual.' : 'Guarde: depois de salvar, ele não é mostrado de novo.'}>
                <div className="flex gap-2">
                  <input className="input font-mono text-xs" value={secret} autoComplete="off" onChange={(e) => setSecret(e.target.value.trim())} />
                  <button type="button" className="btn" onClick={() => setSecret(randomSecret())}>
                    <KeyRound size={14} /> Gerar
                  </button>
                </div>
              </Field>
            </div>
          </>
        )}

        {source === 'mqtt' && (
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            <Field label="Endereço do broker">
              <input className="input" value={mqtt.url} placeholder="mqtts://broker.fornecedor.com:8883" onChange={(e) => setMqtt((m) => ({ ...m, url: e.target.value }))} />
            </Field>
            <Field label="Tópicos (um por linha)">
              <textarea className="input h-16 font-mono text-xs" value={mqtt.topics} placeholder="medidores/+/leitura" onChange={(e) => setMqtt((m) => ({ ...m, topics: e.target.value }))} />
            </Field>
            {secretField('mqttUsername', 'Usuário')}
            {secretField('mqttPassword', 'Senha')}
            <Field label="ID do cliente (opcional)">
              <input className="input" value={mqtt.clientId} onChange={(e) => setMqtt((m) => ({ ...m, clientId: e.target.value }))} />
            </Field>
            <Field label="Guardar mensagens durante quedas" hint="Precisa do ID do cliente e de um broker que aceite.">
              <Toggle checked={mqtt.keep} onChange={(keep) => setMqtt((m) => ({ ...m, keep }))} />
            </Field>
            <details className="mb-4 text-sm sm:col-span-2">
              <summary className="cursor-pointer text-ink-2">O broker pede certificado</summary>
              <div className="mt-3 grid grid-cols-1 gap-x-4 sm:grid-cols-3">
                {secretField('mqttCa', 'CA (PEM)', true)}
                {secretField('mqttCert', 'Certificado (PEM)', true)}
                {secretField('mqttKey', 'Chave privada (PEM)', true)}
              </div>
            </details>
          </div>
        )}

        {source === 'file' && (
          <>
            <p className="mb-3 text-xs text-ink-2">O fornecedor grava arquivos CSV ou Parquet num bucket, e os novos são lidos a cada 5 minutos. Cada arquivo entra uma vez só.</p>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              <Field label="Onde ficam os arquivos">
                <select className="input" value={driver} onChange={(e) => setBatch((b) => ({ ...b, driver: e.target.value }))}>
                  <option value="s3">AWS S3 (ou compatível)</option>
                  <option value="azure">Azure Blob</option>
                  <option value="gcs">Google Cloud Storage</option>
                </select>
              </Field>
              {FILE_FIELDS[driver].settings.map(([k, label]) => (
                <Field key={k} label={label}>
                  <input className="input" value={batch[k] ?? ''} onChange={(e) => setBatch((b) => ({ ...b, [k]: e.target.value }))} />
                </Field>
              ))}
              {FILE_FIELDS[driver].secrets.map(([k, label]) => secretField(k, label, k === 'credentialsJson'))}
            </div>
          </>
        )}

        {source === 'sheet' && <p className="text-sm text-ink-2">Para leituras feitas em campo ou exportadas de outro sistema. Mapeie as colunas com uma planilha de exemplo e salve; depois use o botão "Importar planilha" no cartão da conexão.</p>}
      </Step>

      <Step n={3} title="Um exemplo do dado">
        <div className="mb-3 flex flex-wrap gap-2">
          {source === 'api' && (
            <button type="button" className="btn btn-primary" disabled={!baseUrl || !req.path || fetchSample.isPending} onClick={() => fetchSample.mutate()}>
              <Search size={14} /> {fetchSample.isPending ? 'Consultando…' : 'Buscar na API'}
            </button>
          )}
          {(source === 'webhook' || source === 'mqtt') && conn.id && (
            <button type="button" className="btn btn-primary" disabled={last.isPending} onClick={() => last.mutate()}>
              <Inbox size={14} /> Usar a última mensagem recebida
            </button>
          )}
          <label className="btn cursor-pointer">
            <Upload size={14} /> Enviar arquivo de exemplo
            <input type="file" className="hidden" accept=".csv,.xlsx,.json,.txt" onChange={(e) => void openFile(e.target.files?.[0])} />
          </label>
        </div>
        {source !== 'sheet' && source !== 'file' && (
          <>
            <textarea className="input h-28 font-mono text-xs" placeholder="Ou cole aqui uma mensagem de exemplo em JSON" value={sampleText} onChange={(e) => setSampleText(e.target.value)} />
            <button type="button" className="btn mt-2 text-xs" disabled={!sampleText.trim()} onClick={pasteSample}>
              Ler este exemplo
            </button>
          </>
        )}
        {(source === 'webhook' || source === 'mqtt') && !conn.id && (
          <p className="mt-2 text-xs text-ink-3">Sem exemplo em mãos? Salve assim mesmo, espere a primeira mensagem chegar e volte aqui para mapear.</p>
        )}
      </Step>

      <Step n={4} title="O que é cada campo">
        <MappingEditor map={map} onChange={setMap} sample={sample} topic={sampleTopic} deviceId={sampleDevice} timezone={timezone} isSheet={source === 'sheet'} />
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
          <Field label="Fuso das datas sem fuso" hint="Em branco: horário de Brasília.">
            <input className="input" value={timezone} placeholder="America/Sao_Paulo" onChange={(e) => setTimezone(e.target.value)} />
          </Field>
          <Field label="Offline depois de (horas sem leitura)" hint="Use mais que o intervalo de envio do medidor.">
            <input className="input" type="number" min={1} value={offline} onChange={(e) => setOffline(e.target.value)} />
          </Field>
          <Field label="Conexão ativa">
            <Toggle checked={enabled} onChange={setEnabled} />
          </Field>
        </div>
      </Step>
    </Modal>
  );
}

/** Endereço e segredo para entregar ao fornecedor. */
function WebhookData({ id, secret, auth, header, onClose }: { id: string; secret: string; auth: string; header?: string; onClose: () => void }) {
  const toast = useToast();
  const url = `${window.location.origin}/api/integrations/webhooks/${id}${auth === 'url' ? `?token=${encodeURIComponent(secret)}` : ''}`;
  const rows: [string, string][] = [
    ['Endereço (POST, JSON)', url],
    ...(auth === 'header' ? [[`Cabeçalho ${header || 'x-webhook-token'}`, secret] as [string, string]] : []),
    ...(auth === 'hmac' ? [[`Segredo da assinatura (cabeçalho ${header || 'x-signature'}, HMAC-SHA256 em hexadecimal)`, secret] as [string, string]] : []),
  ];
  return (
    <Modal title="Entregue ao fornecedor" open onClose={onClose} wide footer={<button className="btn btn-primary" onClick={onClose}>Já copiei</button>}>
      <p className="mb-4 text-sm text-ink-2">O segredo só aparece agora. Se perder, gere outro editando a conexão.</p>
      {rows.map(([label, value]) => (
        <div key={label} className="mb-4">
          <div className="label">{label}</div>
          <div className="flex gap-2">
            <code className="input break-all font-mono text-xs">{value}</code>
            <button className="btn px-2.5" title="Copiar" aria-label={`Copiar ${label}`} onClick={() => void navigator.clipboard.writeText(value).then(() => toast('Copiado'))}>
              <Copy size={14} />
            </button>
          </div>
        </div>
      ))}
    </Modal>
  );
}
