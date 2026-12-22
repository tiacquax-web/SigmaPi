import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Database } from 'lucide-react';
import { useState } from 'react';
import { Card, Empty, Field, Modal, PageHeader, Spinner, StatTile, Tag, Toggle, useToast } from '../components/ui';
import { api } from '../lib/api';
import { ago, bytes, date, dateTime, num } from '../lib/format';
import type { StorageConnection, StorageOverview } from '../lib/types';

/** Espaço usado pelas leituras e o prazo de cada integração. Só a administração da plataforma. */
export function StoragePage() {
  const { data, isLoading, error } = useQuery({ queryKey: ['storage'], queryFn: () => api.get<StorageOverview>('/platform/storage') });
  const [editing, setEditing] = useState<StorageConnection | null>(null);
  const cleaning = data?.connections.filter((c) => c.enabled).length ?? 0;

  return (
    <>
      <PageHeader
        title="Armazenamento"
        subtitle="Quanto espaço as leituras ocupam e por quanto tempo cada integração guarda todas elas. Depois do prazo ficam só os resumos."
      />
      {isLoading ? (
        <Spinner />
      ) : !data ? (
        <div className="card p-5 text-sm text-critical">{(error as Error | null)?.message ?? 'Não foi possível carregar'}</div>
      ) : (
        <>
          <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Banco de dados" value={bytes(data.databaseBytes)} hint="tudo o que está gravado" />
            <StatTile label="Leituras" value={bytes(data.readingsBytes)} hint="de todas as integrações" />
            <StatTile
              label="Já compactadas"
              value={data.compressedBytes === null ? '—' : bytes(data.compressedBytes)}
              hint={data.hotBytes === null ? 'banco sem compactação' : `${bytes(data.hotBytes)} dos últimos dias, ainda sem compactar`}
            />
            <StatTile label="Limpeza ligada" value={`${cleaning} de ${data.connections.length}`} hint="integrações" />
          </div>
          <Card bodyClass="p-0">
            {!data.connections.length ? (
              <Empty icon={<Database size={28} />} title="Nenhuma integração ainda">
                Quando houver integrações recebendo leituras, o prazo de cada uma aparece aqui.
              </Empty>
            ) : (
              <div className="overflow-x-auto">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Integração</th>
                      <th className="text-right">Dispositivos</th>
                      <th className="text-right">Leituras</th>
                      <th className="text-right">Últimas 24 h</th>
                      <th>Desde</th>
                      <th>Prazo</th>
                      <th>Limpeza</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {data.connections.map((c) => (
                      <tr key={c.id}>
                        <td>
                          <div className="font-medium">{c.name}</div>
                          <div className="text-xs text-ink-3">
                            {c.provider} · {c.tenant}
                          </div>
                        </td>
                        <td className="tabular text-right text-ink-2">{num(c.devices, 0)}</td>
                        <td className="tabular text-right text-ink-2">{num(c.readings, 0)}</td>
                        <td className="tabular text-right text-ink-2">{num(c.readingsLastDay, 0)}</td>
                        <td className="whitespace-nowrap text-ink-2">{c.oldest ? date(c.oldest) : '—'}</td>
                        <td className="whitespace-nowrap text-ink-2">{c.enabled ? `${c.rawDays} dias` : 'Guarda tudo'}</td>
                        <td>
                          <Tag tone={c.enabled ? 'good' : 'muted'}>{c.enabled ? 'Ligada' : 'Desligada'}</Tag>
                          <div className="mt-1 text-xs text-ink-3">{status(c)}</div>
                          {c.enabled && c.lastError && <div className="mt-1 text-xs text-critical">{c.lastError}</div>}
                        </td>
                        <td className="text-right">
                          <button className="btn" onClick={() => setEditing(c)}>
                            Definir prazo
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </>
      )}
      {editing && data && <RetentionModal conn={editing} min={data.minRawDays} onClose={() => setEditing(null)} />}
    </>
  );
}

function status(c: StorageConnection): string {
  if (!c.enabled) return 'nada é apagado';
  if (c.startsAt && new Date(c.startsAt).getTime() > Date.now()) return `começa a ter o que limpar em ${date(c.startsAt)}`;
  if (!c.lastRunAt) return 'primeira limpeza na próxima madrugada';
  return `${num(c.removedTotal, 0)} leituras resumidas, última limpeza ${ago(c.lastRunAt)}`;
}

function RetentionModal({ conn, min, onClose }: { conn: StorageConnection; min: number; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [enabled, setEnabled] = useState(conn.enabled);
  const [days, setDays] = useState(String(conn.rawDays));
  const [sure, setSure] = useState(false);
  const rawDays = Number(days);
  const valid = Number.isInteger(rawDays) && rawDays >= min && rawDays <= 3650;
  // Ligar ou encurtar o prazo apaga leituras sem volta: pede a confirmação.
  const erases = enabled && (!conn.enabled || rawDays < conn.rawDays);
  const save = useMutation({
    mutationFn: () => api.put(`/platform/storage/connections/${conn.id}`, { enabled, rawDays }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['storage'] });
      toast(enabled ? 'Prazo salvo. A limpeza roda de madrugada, às 4h30' : 'Limpeza desligada');
      onClose();
    },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  return (
    <Modal
      title={`Prazo das leituras: ${conn.name}`}
      open
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={save.isPending || !valid || (erases && !sure)} onClick={() => save.mutate()}>
            Salvar
          </button>
        </>
      }
    >
      <div className="mb-4 flex items-center justify-between gap-3">
        <span className="text-sm font-medium">Limpar as leituras antigas</span>
        <Toggle checked={enabled} onChange={setEnabled} />
      </div>
      <Field label="Guardar todas as leituras por (dias)" hint={`Mínimo de ${min} dias.`}>
        <input className="input" type="number" min={min} max={3650} value={days} onChange={(e) => setDays(e.target.value)} disabled={!enabled} />
      </Field>
      <div className="rounded-lg border border-line bg-surface-2 p-3 text-sm text-ink-2">
        <div className="mb-1 font-medium text-ink">O que fica depois do prazo</div>
        <ul className="list-disc space-y-1 pl-5">
          <li>Medidores: a última leitura de cada hora e todas as do arquivo da GroupLink. É desse resumo que saem o consumo por hora, dia e ciclo e o padrão da unidade, então os alertas não mudam.</li>
          <li>Reservatórios: um nível a cada 15 minutos.</li>
          <li>Bateria e sinal: um valor por dia.</li>
          <li>Leituras feitas por pessoas, fotos, trocas de medidor e fechamentos não são apagados.</li>
        </ul>
        {conn.oldest && enabled && valid && <div className="mt-2">Primeira leitura guardada: {dateTime(conn.oldest)}.</div>}
      </div>
      {erases && (
        <label className="mt-4 flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-0.5" checked={sure} onChange={(e) => setSure(e.target.checked)} />
          <span>Entendo que as leituras detalhadas mais antigas que {valid ? rawDays : '…'} dias serão apagadas e não voltam.</span>
        </label>
      )}
    </Modal>
  );
}
