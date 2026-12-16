import { useMutation, useQueryClient } from '@tanstack/react-query';
import { BellOff, Check, CheckCheck } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { AlertStatusBadge, Card, Empty, PageHeader, Segmented, SeverityBadge, Spinner, Tag, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { ago, dateTime, num } from '../lib/format';
import { useAlerts, useDeviceIndex } from '../lib/queries';
import type { AlertStatus, Severity } from '../lib/types';

export function AlertsPage() {
  const [status, setStatus] = useState<AlertStatus | 'all'>('open');
  const [severity, setSeverity] = useState<Severity | ''>('');
  const { data, isLoading } = useAlerts(status === 'all' ? undefined : status, { severity: severity || undefined });
  const devices = useDeviceIndex();
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const act = useMutation({
    mutationFn: async ({ id, action, metam }: { id: string; action: 'acknowledge' | 'resolve'; metam?: boolean }) => {
      await api.post(`/admin/alerts/${id}/${action}`);
      // Alerta que veio da Metam: marca como visto e muda a situação lá também (só administradores).
      if (!metam) return { metam: null };
      try {
        await api.post(`/admin/metam/alerts/${id}`, { seen: true, status: action === 'resolve' ? 'finished' : 'pending' });
        return { metam: 'ok' };
      } catch (e) {
        return { metam: (e as Error).message };
      }
    },
    onSuccess: (r, v) => {
      void qc.invalidateQueries({ queryKey: ['alerts'] });
      void qc.invalidateQueries({ queryKey: ['overview'] });
      const base = v.action === 'acknowledge' ? 'Alerta reconhecido' : 'Alerta resolvido';
      if (r.metam === 'ok') toast(`${base} aqui e na Metam`);
      else if (r.metam) toast(`${base} aqui, mas a Metam recusou: ${r.metam}`, 'error');
      else toast(base);
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const canAct = can('operator');
  const isAdmin = can('admin');

  return (
    <>
      <PageHeader
        title="Alertas"
        subtitle="Reconheça para avisar a equipe que alguém está cuidando; resolva quando o problema acabar. Regras com resolução automática fecham sozinhas."
        actions={
          'Notification' in window &&
          Notification.permission === 'default' && (
            <button className="btn" onClick={() => Notification.requestPermission()}>
              Ativar notificações do navegador
            </button>
          )
        }
      />
      <Card
        bodyClass="p-0"
        title={
          <Segmented
            value={status}
            onChange={setStatus}
            options={[
              { value: 'open', label: 'Abertos' },
              { value: 'acknowledged', label: 'Reconhecidos' },
              { value: 'resolved', label: 'Resolvidos' },
              { value: 'all', label: 'Todos' },
            ]}
          />
        }
        actions={
          <select className="input h-8 w-44 py-1 text-xs" value={severity} onChange={(e) => setSeverity(e.target.value as Severity | '')}>
            <option value="">Todas as severidades</option>
            <option value="critical">Crítico</option>
            <option value="warning">Atenção</option>
            <option value="info">Informativo</option>
          </select>
        }
      >
        {isLoading ? (
          <Spinner />
        ) : !data?.items.length ? (
          <Empty icon={<BellOff size={28} />} title={status === 'open' ? 'Nenhum alerta aberto' : 'Nada por aqui'}>
            {status === 'open' ? 'Quando uma regra disparar, o alerta aparece aqui na hora.' : undefined}
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Severidade</th>
                  <th>Alerta</th>
                  <th>Dispositivo</th>
                  <th>Disparado</th>
                  <th>Situação</th>
                  {canAct && <th />}
                </tr>
              </thead>
              <tbody>
                {data.items.map((a) => {
                  const d = a.deviceId ? devices.get(a.deviceId) : undefined;
                  return (
                    <tr key={a.id}>
                      <td>
                        <SeverityBadge severity={a.severity} />
                      </td>
                      <td className="max-w-md">
                        <div>{a.message}</div>
                        {a.source === 'provider' && (
                          <div className="mt-0.5">
                            <Tag>Alarme do provedor{a.code ? ` · ${a.code}` : ''}</Tag>
                          </div>
                        )}
                        {a.value !== null && <div className="tabular text-xs text-ink-3">Valor medido: {num(a.value, 2)}</div>}
                      </td>
                      <td>
                        {d ? (
                          <Link to={`/dispositivos/${d.id}`} className="hover:underline">
                            {d.name}
                          </Link>
                        ) : a.condominiumId ? (
                          <Link to={`/condominios/${a.condominiumId}`} className="hover:underline">
                            Condomínio inteiro
                          </Link>
                        ) : (
                          <span className="text-ink-3">—</span>
                        )}
                        {d?.location?.site && <div className="text-xs text-ink-3">{d.location.site}</div>}
                      </td>
                      <td className="whitespace-nowrap">
                        <div>{ago(a.triggeredAt)}</div>
                        <div className="text-xs text-ink-3">{dateTime(a.triggeredAt)}</div>
                      </td>
                      <td>
                        <AlertStatusBadge status={a.status} />
                        {a.acknowledgedBy && <div className="mt-0.5 text-xs text-ink-3">por {a.acknowledgedBy}</div>}
                        {a.resolvedAt && <div className="mt-0.5 text-xs text-ink-3">{dateTime(a.resolvedAt)}</div>}
                      </td>
                      {canAct && (
                        <td className="text-right">
                          <div className="flex justify-end gap-1.5">
                            {a.status === 'open' && (
                              <button className="btn h-8 px-2.5 text-xs" disabled={act.isPending} onClick={() => act.mutate({ id: a.id, action: 'acknowledge', metam: isAdmin && !!a.code?.startsWith('metam_') })}>
                                <Check size={14} /> Reconhecer
                              </button>
                            )}
                            {a.status !== 'resolved' && (
                              <button className="btn h-8 px-2.5 text-xs" disabled={act.isPending} onClick={() => act.mutate({ id: a.id, action: 'resolve', metam: isAdmin && !!a.code?.startsWith('metam_') })}>
                                <CheckCheck size={14} /> Resolver
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
