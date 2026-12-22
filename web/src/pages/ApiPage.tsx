import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, Copy, KeyRound, Plus, Trash2, Webhook } from 'lucide-react';
import { useState } from 'react';
import { Card, Empty, Field, Modal, PageHeader, Spinner, Tag, useToast } from '../components/ui';
import { api } from '../lib/api';
import { ago, dateTime } from '../lib/format';
import type { ApiKey, WebhookSub } from '../lib/types';

const SCOPES: { value: string; label: string }[] = [
  { value: 'devices:read', label: 'Ler dispositivos, medidores e reservatórios' },
  { value: 'condominiums:read', label: 'Ler condomínios, unidades e responsáveis' },
  { value: 'readings:read', label: 'Ler leituras e séries' },
  { value: 'alerts:read', label: 'Ler alertas' },
  { value: 'alerts:write', label: 'Reconhecer alertas' },
  { value: 'reports:read', label: 'Relatórios e análises (com condomínios, o consumo por unidade)' },
  { value: 'realtime', label: 'Tempo real (Socket.IO)' },
];
const EVENTS: { value: string; label: string }[] = [
  { value: 'readings.ingested', label: 'Novas leituras' },
  { value: 'alert.opened', label: 'Alerta aberto' },
  { value: 'alert.updated', label: 'Alerta reconhecido/resolvido' },
  { value: 'device.status_changed', label: 'Dispositivo online/offline' },
  { value: 'condominium.digest', label: 'Resumo diário do condomínio' },
  { value: 'insight.leak_suspected', label: 'Suspeita de vazamento (com a unidade)' },
  { value: 'condominium.consumption_report', label: 'Relatório de consumo por unidade' },
  { value: 'condominium.billing_closed', label: 'Cobrança fechada, com o valor de cada unidade' },
];

function Secret({ label, value, note }: { label: string; value: string; note: string }) {
  const toast = useToast();
  return (
    <div className="rounded-xl border border-warning/40 bg-warning/10 p-4">
      <div className="mb-2 text-sm font-medium">{label}</div>
      <div className="flex gap-2">
        <code className="input break-all font-mono text-xs">{value}</code>
        <button
          className="btn px-2.5"
          onClick={() => {
            void navigator.clipboard.writeText(value);
            toast('Copiado');
          }}
        >
          <Copy size={14} />
        </button>
      </div>
      <div className="mt-2 text-xs text-ink-2">{note}</div>
    </div>
  );
}

export function ApiPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const keys = useQuery({ queryKey: ['api-keys'], queryFn: () => api.get<ApiKey[]>('/admin/api-keys') });
  const hooks = useQuery({ queryKey: ['webhooks'], queryFn: () => api.get<WebhookSub[]>('/admin/webhooks') });
  const [newKey, setNewKey] = useState(false);
  const [newHook, setNewHook] = useState(false);
  const revoke = useMutation({
    mutationFn: (id: string) => api.del(`/admin/api-keys/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['api-keys'] });
      toast('Chave revogada');
    },
  });
  const removeHook = useMutation({
    mutationFn: (id: string) => api.del(`/admin/webhooks/${id}`),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['webhooks'] });
      toast('Webhook removido');
    },
  });

  return (
    <>
      <PageHeader
        title="API e webhooks"
        subtitle="Como os seus outros sistemas (ERP, BI, apps) recebem os dados do SigmaPi."
        actions={
          <a className="btn" href="/docs" target="_blank" rel="noreferrer">
            <BookOpen size={15} /> Documentação da API
          </a>
        }
      />
      <div className="grid grid-cols-1 gap-4 2xl:grid-cols-2">
        <Card
          title={
            <span className="flex items-center gap-2">
              <KeyRound size={16} /> Chaves de API
            </span>
          }
          actions={
            <button className="btn h-8 px-2.5 text-xs" onClick={() => setNewKey(true)}>
              <Plus size={14} /> Nova chave
            </button>
          }
          bodyClass="p-0"
        >
          <p className="border-b border-line px-5 py-3 text-xs text-ink-2">
            Os sistemas consultam <code>/api/v1/*</code> enviando o cabeçalho <code>x-api-key</code>. Cada chave só acessa o que os escopos permitem.
          </p>
          {keys.isLoading ? (
            <Spinner />
          ) : !keys.data?.length ? (
            <Empty title="Nenhuma chave criada" />
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Escopos</th>
                  <th>Último uso</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {keys.data.map((k) => (
                  <tr key={k.id} className={k.enabled ? '' : 'opacity-50'}>
                    <td>
                      <div className="font-medium">{k.name}</div>
                      <div className="font-mono text-xs text-ink-3">{k.prefix}…</div>
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1">
                        {k.scopes.map((s) => (
                          <Tag key={s}>{s}</Tag>
                        ))}
                      </div>
                    </td>
                    <td className="text-ink-2">{k.enabled ? ago(k.lastUsedAt) : 'Revogada'}</td>
                    <td className="text-right">
                      {k.enabled && (
                        <button className="btn btn-ghost btn-danger p-1.5" title="Revogar" onClick={() => confirm(`Revogar a chave "${k.name}"? Os sistemas que a usam perdem o acesso na hora.`) && revoke.mutate(k.id)}>
                          <Trash2 size={14} />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>

        <Card
          title={
            <span className="flex items-center gap-2">
              <Webhook size={16} /> Webhooks de saída
            </span>
          }
          actions={
            <button className="btn h-8 px-2.5 text-xs" onClick={() => setNewHook(true)}>
              <Plus size={14} /> Novo webhook
            </button>
          }
          bodyClass="p-0"
        >
          <p className="border-b border-line px-5 py-3 text-xs text-ink-2">
            O SigmaPi envia (POST) os eventos para a URL do seu sistema, assinados com HMAC-SHA256 no cabeçalho <code>X-SigmaPi-Signature</code>.
          </p>
          {hooks.isLoading ? (
            <Spinner />
          ) : !hooks.data?.length ? (
            <Empty title="Nenhum webhook configurado" />
          ) : (
            <table className="table">
              <thead>
                <tr>
                  <th>Destino</th>
                  <th>Eventos</th>
                  <th>Última entrega</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {hooks.data.map((h) => (
                  <tr key={h.id}>
                    <td className="max-w-[260px]">
                      <div className="font-medium">{h.name}</div>
                      <div className="truncate text-xs text-ink-3">{h.url}</div>
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1">
                        {h.events.map((e) => (
                          <Tag key={e}>{e}</Tag>
                        ))}
                      </div>
                    </td>
                    <td className="text-xs">
                      {h.lastDeliveryAt ? (
                        <>
                          <span className={h.lastStatus?.startsWith('2') ? 'text-good-ink' : 'text-critical'}>{h.lastStatus}</span>
                          <div className="text-ink-3">{dateTime(h.lastDeliveryAt)}</div>
                        </>
                      ) : (
                        <span className="text-ink-3">Nenhuma</span>
                      )}
                    </td>
                    <td className="text-right">
                      <button className="btn btn-ghost btn-danger p-1.5" onClick={() => confirm('Remover este webhook?') && removeHook.mutate(h.id)}>
                        <Trash2 size={14} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      </div>

      <Card className="mt-4" title="Exemplo de uso">
        <pre className="scroll-thin overflow-x-auto rounded-lg bg-surface-2 p-4 text-xs leading-relaxed">{`# Reservatórios com nível atual
curl -H "x-api-key: sk_sigmapi_..." ${window.location.origin}/api/v1/reservoirs

# Leituras de um dispositivo, agregadas por hora
curl -H "x-api-key: sk_sigmapi_..." "${window.location.origin}/api/v1/devices/<id>/readings?metric=volume&bucket=1%20hour"

# Condomínios e unidades (com o código do seu sistema em externalCode)
curl -H "x-api-key: sk_sigmapi_..." ${window.location.origin}/api/v1/condominiums
curl -H "x-api-key: sk_sigmapi_..." ${window.location.origin}/api/v1/condominiums/<id>/units

# Consumo por unidade no período (JSON; use format=csv para planilha)
curl -H "x-api-key: sk_sigmapi_..." "${window.location.origin}/api/v1/condominiums/<id>/consumption?from=2026-11-01&to=2026-11-30"

# Tempo real (JavaScript)
const socket = io("${window.location.origin}/realtime", { auth: { apiKey: "sk_sigmapi_..." } });
socket.on("reading", (r) => console.log(r));`}</pre>
      </Card>

      {newKey && <NewKey onClose={() => setNewKey(false)} />}
      {newHook && <NewHook onClose={() => setNewHook(false)} />}
    </>
  );
}

function Checks({ options, value, onChange }: { options: { value: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="space-y-2">
      {options.map((o) => (
        <label key={o.value} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={value.includes(o.value)} onChange={(e) => onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))} />
          {o.label} <span className="text-xs text-ink-3">{o.value}</span>
        </label>
      ))}
    </div>
  );
}

function NewKey({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<string[]>(['devices:read', 'readings:read']);
  const create = useMutation({
    mutationFn: () => api.post<{ key: string }>('/admin/api-keys', { name, scopes }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['api-keys'] }),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  return (
    <Modal
      title="Nova chave de API"
      open
      onClose={onClose}
      footer={
        create.data ? (
          <button className="btn btn-primary" onClick={onClose}>
            Já copiei, fechar
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn btn-primary" disabled={!name || !scopes.length || create.isPending} onClick={() => create.mutate()}>
              Gerar chave
            </button>
          </>
        )
      }
    >
      {create.data ? (
        <Secret label="Sua nova chave" value={create.data.key} note="Esta é a única vez que a chave aparece. Guarde-a num local seguro." />
      ) : (
        <>
          <Field label="Nome (qual sistema vai usar)">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="ERP financeiro" />
          </Field>
          <Field label="Permissões">
            <Checks options={SCOPES} value={scopes} onChange={setScopes} />
          </Field>
        </>
      )}
    </Modal>
  );
}

function NewHook({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [name, setName] = useState('');
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<string[]>(['alert.opened']);
  const create = useMutation({
    mutationFn: () => api.post<WebhookSub>('/admin/webhooks', { name, url, events }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['webhooks'] }),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  return (
    <Modal
      title="Novo webhook"
      open
      onClose={onClose}
      footer={
        create.data ? (
          <button className="btn btn-primary" onClick={onClose}>
            Já copiei, fechar
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn btn-primary" disabled={!name || !url || !events.length || create.isPending} onClick={() => create.mutate()}>
              Criar
            </button>
          </>
        )
      }
    >
      {create.data?.secret ? (
        <Secret label="Segredo para validar a assinatura" value={create.data.secret} note="Use este segredo no seu sistema para conferir o cabeçalho X-SigmaPi-Signature. Ele não será mostrado de novo." />
      ) : (
        <>
          <Field label="Nome">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Central de chamados" />
          </Field>
          <Field label="URL de destino">
            <input className="input" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://meusistema.com.br/webhooks/sigmapi" />
          </Field>
          <Field label="Eventos">
            <Checks options={EVENTS} value={events} onChange={setEvents} />
          </Field>
        </>
      )}
    </Modal>
  );
}
