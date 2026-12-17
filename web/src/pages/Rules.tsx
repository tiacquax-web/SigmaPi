import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellPlus, Pencil, Plus, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { DevicePicker } from '../components/DevicePicker';
import { Card, Empty, Field, Modal, PageHeader, SeverityBadge, Spinner, Tag, Toggle, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { conditionLabel, CONSUMPTION_METRICS, PATTERN_SENSITIVITY, patternSensitivityText, kindLabel, metricLabel, metricName, metricUnit, num, RESERVOIR_BAND_CHOICES, reservoirBandText } from '../lib/format';
import { useDeviceIndex } from '../lib/queries';
import type { AlertCondition, AlertRule, Condominium, DeviceKind, Severity } from '../lib/types';
import { useCondos } from './Condominiums';

/** Modelos de regra para reservatórios: usam as faixas cadastradas em cada reservatório. */
export const RESERVOIR_TEMPLATES: { label: string; rule: Partial<AlertRule> }[] = [
  { label: 'Reservatório abaixo do mínimo', rule: { name: 'Reservatório abaixo do mínimo', deviceKind: 'reservoir', metric: 'reservoir_band', condition: 'lte', threshold: 1, severity: 'warning' } },
  { label: 'Reservatório em nível crítico', rule: { name: 'Reservatório em nível crítico', deviceKind: 'reservoir', metric: 'reservoir_band', condition: 'lte', threshold: 0, severity: 'critical' } },
  { label: 'Risco de transbordo', rule: { name: 'Reservatório com risco de transbordo', deviceKind: 'reservoir', metric: 'reservoir_band', condition: 'gte', threshold: 4, severity: 'warning' } },
  { label: 'Reservatório sem comunicação', rule: { name: 'Reservatório sem comunicação há 1 hora', deviceKind: 'reservoir', metric: 'level_percent', condition: 'no_data', threshold: 3600, severity: 'warning' } },
];

/** Modelo de regra pelo padrão aprendido de cada dispositivo. */
export const PATTERN_TEMPLATE = { label: 'Consumo fora do padrão', rule: { name: 'Consumo fora do padrão do dispositivo', metric: 'pattern_score', condition: 'gte', threshold: 2, severity: 'warning' } } as { label: string; rule: Partial<AlertRule> };

const TEMPLATES: { label: string; rule: Partial<AlertRule> }[] = [
  PATTERN_TEMPLATE,
  ...RESERVOIR_TEMPLATES,
  { label: 'Medidor sem comunicação', rule: { name: 'Medidor sem comunicação há 1 hora', deviceKind: 'meter', metric: 'volume', condition: 'no_data', threshold: 3600, severity: 'warning' } },
  { label: 'Vazão alta', rule: { name: 'Vazão acima do limite', deviceKind: 'meter', metric: 'flow', condition: 'gt', threshold: 10, severity: 'warning' } },
  { label: 'Unidade gastando muito no dia', rule: { name: 'Unidade acima de 1.000 L no dia', deviceKind: 'meter', metric: 'consumption_today', condition: 'gt', threshold: 1, severity: 'warning' } },
  { label: 'Bateria baixa', rule: { name: 'Bateria abaixo de 25%', metric: 'battery', condition: 'lt', threshold: 25, severity: 'info' } },
];

export function RulesPage() {
  const { data, isLoading } = useQuery({ queryKey: ['rules'], queryFn: () => api.get<AlertRule[]>('/admin/alert-rules') });
  const devices = useDeviceIndex();
  const condos = useCondos();
  const condoName = new Map((condos.data ?? []).map((c) => [c.id, c.name]));
  const { can } = useAuth();
  const qc = useQueryClient();
  const toast = useToast();
  const [editing, setEditing] = useState<Partial<AlertRule> | null>(null);
  const toggle = useMutation({
    mutationFn: (r: AlertRule) => api.patch(`/admin/alert-rules/${r.id}`, { enabled: !r.enabled }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['rules'] }),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const admin = can('admin');

  return (
    <>
      <PageHeader
        title="Regras de alerta"
        subtitle="Regras padrão valem para todos. Também dá para criar regras só de um condomínio ou de um dispositivo, além das padrão."
        actions={
          admin && (
            <button className="btn btn-primary" onClick={() => setEditing({})}>
              <Plus size={15} /> Nova regra
            </button>
          )
        }
      />
      {admin && (
        <div className="mb-4 flex flex-wrap items-center gap-2">
          <span className="text-xs text-ink-3">Começar de um modelo:</span>
          {TEMPLATES.map((t) => (
            <button key={t.label} className="btn h-8 px-2.5 text-xs" onClick={() => setEditing(t.rule)}>
              <BellPlus size={13} /> {t.label}
            </button>
          ))}
        </div>
      )}
      <Card bodyClass="p-0">
        {isLoading ? (
          <Spinner />
        ) : !data?.length ? (
          <Empty title="Nenhuma regra ainda">Use um dos modelos acima para começar.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <table className="table">
              <thead>
                <tr>
                  <th>Regra</th>
                  <th>Condição</th>
                  <th>Vale para</th>
                  <th>Severidade</th>
                  <th>Avisar</th>
                  <th>Ativa</th>
                  {admin && <th />}
                </tr>
              </thead>
              <tbody>
                {data.map((r) => (
                  <tr key={r.id}>
                    <td className="font-medium">{r.name}</td>
                    <td className="text-ink-2">{ruleText(r)}</td>
                    <td>{scopeText(r, devices.get(r.deviceId ?? '')?.name, condoName.get(r.condominiumId ?? ''))}</td>
                    <td>
                      <SeverityBadge severity={r.severity} />
                    </td>
                    <td className="text-xs text-ink-2">
                      {[...(r.notify.emails ?? []), ...(r.notify.webhookUrls ?? []).map(() => 'webhook')].join(', ') || <span className="text-ink-3">só no painel</span>}
                    </td>
                    <td>
                      <Toggle checked={r.enabled} disabled={!admin} onChange={() => toggle.mutate(r)} />
                    </td>
                    {admin && (
                      <td className="text-right">
                        <button className="btn btn-ghost p-1.5" onClick={() => setEditing(r)}>
                          <Pencil size={14} />
                        </button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      {editing && <RuleForm rule={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

export function ruleText(r: Pick<AlertRule, 'metric' | 'condition' | 'threshold'>) {
  if (r.metric === 'pattern_score') return `Fora do padrão aprendido de cada dispositivo (${patternSensitivityText(r.threshold)})`;
  if (r.metric === 'reservoir_band' && r.condition !== 'no_data') return reservoirBandText(r.condition, r.threshold);
  if (r.condition === 'no_data') return `Sem leitura de ${metricName(r.metric).toLowerCase()} por ${num(r.threshold / 60, 0)} min`;
  const liters = CONSUMPTION_METRICS.includes(r.metric) ? ` (${num(r.threshold * 1000, 0)} L)` : '';
  return `${metricName(r.metric)} ${conditionLabel[r.condition]} ${num(r.threshold, 3)} ${metricUnit[r.metric] ?? ''}${liters}`;
}

export function scopeText(r: AlertRule, deviceName?: string, condoName?: string) {
  if (r.deviceId) return deviceName ?? 'Um dispositivo';
  const kind = r.deviceKind ? kindLabel[r.deviceKind].toLowerCase() : null;
  if (r.condominiumId) return `${condoName ?? 'Um condomínio'}${kind ? ` · ${kind}` : ''}`;
  return kind ? `Padrão · todos: ${kind}` : 'Padrão · todos os dispositivos';
}

type Scope = 'kind' | 'condo' | 'device';

export function RuleForm({ rule, onClose, lockCondo }: { rule: Partial<AlertRule>; onClose: () => void; lockCondo?: Condominium }) {
  const qc = useQueryClient();
  const toast = useToast();
  const condos = useCondos();
  const [scope, setScope] = useState<Scope>(rule.deviceId ? 'device' : rule.condominiumId || lockCondo ? 'condo' : 'kind');
  const [f, setF] = useState({
    name: rule.name ?? '',
    condominiumId: rule.condominiumId ?? lockCondo?.id ?? '',
    deviceId: rule.deviceId ?? '',
    deviceKind: (rule.deviceKind ?? '') as DeviceKind | '',
    metric: rule.metric ?? 'level_percent',
    condition: (rule.condition ?? 'lt') as AlertCondition,
    threshold: String(rule.threshold ?? ''),
    severity: (rule.severity ?? 'warning') as Severity,
    autoResolve: rule.autoResolve ?? true,
    enabled: rule.enabled ?? true,
    emails: (rule.notify?.emails ?? []).join(', '),
    webhooks: (rule.notify?.webhookUrls ?? []).join(', '),
  });
  const set = <K extends keyof typeof f>(k: K) => (v: (typeof f)[K]) => setF((s) => ({ ...s, [k]: v }));
  const list = (s: string) => s.split(/[,\s;]+/).map((x) => x.trim()).filter(Boolean);
  const condoWide = f.metric === 'condo_consumption_today';
  const band = f.metric === 'reservoir_band';
  const pattern = f.metric === 'pattern_score';
  const bandChoice = RESERVOIR_BAND_CHOICES.find((c) => c.condition === f.condition && String(c.threshold) === f.threshold);
  const pickMetric = (m: string) => {
    if (m === 'reservoir_band') {
      const c = bandChoice ?? RESERVOIR_BAND_CHOICES[0];
      setF((s) => ({ ...s, metric: m, condition: c.condition, threshold: String(c.threshold), deviceKind: s.deviceKind || 'reservoir' }));
    } else if (m === 'pattern_score') setF((s) => ({ ...s, metric: m, condition: 'gte', threshold: '2' }));
    else setF((s) => ({ ...s, metric: m }));
  };
  const effScope: Scope = condoWide ? 'condo' : scope;
  const body = () => ({
    name: f.name,
    deviceId: effScope === 'device' ? f.deviceId || null : null,
    condominiumId: effScope === 'condo' ? f.condominiumId || null : null,
    deviceKind: effScope !== 'device' && !condoWide && f.deviceKind ? f.deviceKind : null,
    metric: f.metric,
    condition: f.condition,
    threshold: Number(f.threshold.replace(',', '.')),
    severity: f.severity,
    autoResolve: f.autoResolve,
    enabled: f.enabled,
    notify: { emails: list(f.emails), webhookUrls: list(f.webhooks) },
  });
  const done = (m: string) => {
    void qc.invalidateQueries({ queryKey: ['rules'] });
    void qc.invalidateQueries({ queryKey: ['condo-rules'] });
    toast(m);
    onClose();
  };
  const save = useMutation({
    mutationFn: () => (rule.id ? api.patch(`/admin/alert-rules/${rule.id}`, body()) : api.post('/admin/alert-rules', body())),
    onSuccess: () => done(rule.id ? 'Regra atualizada' : 'Regra criada'),
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const del = useMutation({ mutationFn: () => api.del(`/admin/alert-rules/${rule.id}`), onSuccess: () => done('Regra excluída') });

  return (
    <Modal
      title={rule.id ? 'Editar regra' : 'Nova regra de alerta'}
      open
      onClose={onClose}
      wide
      footer={
        <>
          {rule.id && (
            <button className="btn btn-danger mr-auto" onClick={() => confirm('Excluir esta regra?') && del.mutate()}>
              <Trash2 size={14} /> Excluir
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!f.name || f.threshold === '' || (effScope === 'condo' && !f.condominiumId) || (effScope === 'device' && !f.deviceId) || save.isPending} onClick={() => save.mutate()}>
            Salvar
          </button>
        </>
      }
    >
      <Field label="Nome da regra">
        <input className="input" value={f.name} onChange={(e) => set('name')(e.target.value)} />
      </Field>
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
        <Field label="Métrica">
          <select className="input" value={f.metric} onChange={(e) => pickMetric(e.target.value)}>
            {Object.entries(metricLabel).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        </Field>
        {pattern ? (
          <div className="sm:col-span-2">
            <Field label="Sensibilidade" hint="Compara cada dispositivo com o próprio histórico: horário, dia útil ou fim de semana, madrugada.">
              <select className="input" value={f.threshold} onChange={(e) => setF((s) => ({ ...s, condition: 'gte', threshold: e.target.value }))}>
                {!PATTERN_SENSITIVITY.some((x) => String(x.threshold) === f.threshold) && <option value={f.threshold}>Personalizada ({f.threshold})</option>}
                {PATTERN_SENSITIVITY.map((x) => (
                  <option key={x.threshold} value={String(x.threshold)}>
                    {x.label} ({x.hint})
                  </option>
                ))}
              </select>
            </Field>
          </div>
        ) : band ? (
          <div className="sm:col-span-2">
          <Field label="Quando abrir o alerta" hint="Usa as faixas cadastradas em cada reservatório (mínimo, máximo, crítico e transbordo).">
            <select
              className="input"
              value={bandChoice?.key ?? ''}
              onChange={(e) => {
                const c = RESERVOIR_BAND_CHOICES.find((x) => x.key === e.target.value);
                if (c) setF((s) => ({ ...s, condition: c.condition, threshold: String(c.threshold) }));
              }}
            >
              {!bandChoice && <option value="">Escolha…</option>}
              {RESERVOIR_BAND_CHOICES.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.label}
                </option>
              ))}
            </select>
          </Field>
          </div>
        ) : (
          <>
          <Field label="Condição">
            <select className="input" value={f.condition} onChange={(e) => set('condition')(e.target.value as AlertCondition)}>
              {Object.entries(conditionLabel).map(([k, l]) => (
                <option key={k} value={k}>
                  {l}
                </option>
              ))}
            </select>
          </Field>
          <Field
            label={f.condition === 'no_data' ? 'Tempo sem dados (segundos)' : `Valor (${metricUnit[f.metric] ?? ''})`}
            hint={CONSUMPTION_METRICS.includes(f.metric) && f.threshold ? `= ${num(Number(f.threshold.replace(',', '.')) * 1000, 0)} litros` : undefined}
          >
            <input className="input" value={f.threshold} onChange={(e) => set('threshold')(e.target.value)} />
        </Field>
          </>
        )}
      </div>
      {pattern && (
        <div className="mb-4 rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-2">
          Cada medidor e cada caixa d’água aprende o próprio padrão (mínimo de 14 dias com leituras completas) e se adapta quando o consumo muda de patamar. Conferido a cada hora:
          pico fora do horário, acumulado do dia acima ou abaixo do habitual, consumo contínuo de madrugada, horas sem consumo e, nas caixas, nível abaixo do habitual. Medidores com
          “ignorar consumo fora do padrão” ficam de fora.
        </div>
      )}
      {CONSUMPTION_METRICS.includes(f.metric) && (
        <div className="mb-4 rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-2">
          Consumo desde a meia-noite, conferido a cada 5 minutos. O alerta fecha sozinho na virada do dia, se “Resolver sozinho” estiver ligado.
          {condoWide && ' Soma todos os hidrômetros das unidades do condomínio.'}
        </div>
      )}
      <Field label="Vale para">
        {!condoWide && (
          <div className="mb-2 flex flex-wrap gap-4 text-sm">
            {!lockCondo && (
              <label className="flex items-center gap-1.5">
                <input type="radio" checked={scope === 'kind'} onChange={() => setScope('kind')} /> Padrão (todos)
              </label>
            )}
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={scope === 'condo'} onChange={() => setScope('condo')} /> {lockCondo ? 'Todo o condomínio' : 'Um condomínio'}
            </label>
            <label className="flex items-center gap-1.5">
              <input type="radio" checked={scope === 'device'} onChange={() => setScope('device')} /> Um dispositivo
            </label>
          </div>
        )}
        {effScope === 'condo' && (
          <select className="input mb-2" value={f.condominiumId} disabled={!!lockCondo} onChange={(e) => set('condominiumId')(e.target.value)}>
            <option value="">Escolha o condomínio…</option>
            {(lockCondo ? [lockCondo] : condos.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        )}
        {condoWide ? null : effScope !== 'device' ? (
          <select className="input" value={f.deviceKind} onChange={(e) => set('deviceKind')(e.target.value as DeviceKind | '')}>
            <option value="">{effScope === 'condo' ? 'Medidores e reservatórios do condomínio' : 'Todos os dispositivos'}</option>
            {Object.entries(kindLabel).map(([k, l]) => (
              <option key={k} value={k}>
                {l}
              </option>
            ))}
          </select>
        ) : (
          <DevicePicker value={f.deviceId} onChange={set('deviceId')} />
        )}
      </Field>
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-3">
        <Field label="Severidade">
          <select className="input" value={f.severity} onChange={(e) => set('severity')(e.target.value as Severity)}>
            <option value="critical">Crítico</option>
            <option value="warning">Atenção</option>
            <option value="info">Informativo</option>
          </select>
        </Field>
        <Field label="Resolver sozinho">
          <div className="pt-1.5">
            <Toggle checked={f.autoResolve} onChange={set('autoResolve')} />
          </div>
        </Field>
        <Field label="Ativa">
          <div className="pt-1.5">
            <Toggle checked={f.enabled} onChange={set('enabled')} />
          </div>
        </Field>
      </div>
      <Field label="Avisar por e-mail" hint="Separe vários e-mails por vírgula.">
        <input className="input" value={f.emails} onChange={(e) => set('emails')(e.target.value)} placeholder="operacao@empresa.com.br" />
      </Field>
      <Field label="Avisar por webhook (URLs)" hint="O SigmaPi envia um POST com o alerta para cada URL.">
        <input className="input" value={f.webhooks} onChange={(e) => set('webhooks')(e.target.value)} placeholder="https://..." />
      </Field>
      <div className="rounded-lg bg-surface-2 px-3 py-2 text-xs text-ink-2">
        <Tag tone="accent">Prévia</Tag>{' '}
        {pattern
          ? `Abrir alerta quando um dispositivo sair do próprio padrão de consumo (${patternSensitivityText(Number(f.threshold))}).`
          : band && bandChoice
          ? `Abrir alerta quando o reservatório ficar ${bandChoice.label.charAt(0).toLowerCase()}${bandChoice.label.slice(1)}. Cada reservatório usa as próprias faixas.`
          : f.condition === 'no_data'
          ? `Abrir alerta quando ficar ${num(Number(f.threshold || 0) / 60, 0)} min sem leitura de ${metricName(f.metric).toLowerCase()}.`
          : `Abrir alerta quando ${metricName(f.metric).toLowerCase()} for ${conditionLabel[f.condition]} ${f.threshold || '?'} ${metricUnit[f.metric] ?? ''}.`}
      </div>
    </Modal>
  );
}
