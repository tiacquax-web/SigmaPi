import { useQuery } from '@tanstack/react-query';
import { Plus, Trash2, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { AlarmRule, cleanMap, ConnectorMap, FieldInfo, PreviewResponse, VALUE_KINDS, valueKind, ValueRule } from '../../lib/connector';
import { dateTime, metricLabel } from '../../lib/format';
import { Field, Spinner, Tag } from '../ui';

const CUSTOM = '__custom__';
const short = (s: string) => (s.length > 40 ? `${s.slice(0, 40)}…` : s);

/** Escolhe um campo do exemplo, com o valor dele ao lado; também aceita digitar o caminho. */
export function FieldPicker({ value, onChange, fields, empty, fixed }: { value: string; onChange: (v: string) => void; fields: FieldInfo[]; empty?: string; fixed?: string }) {
  const known = !value || fields.some((f) => f.path === value);
  const [typing, setTyping] = useState(false);
  if (typing || !known || !fields.length) {
    return (
      <div className="flex gap-1.5">
        <input className="input min-w-0 font-mono text-xs" value={value} placeholder="caminho do campo" onChange={(e) => onChange(e.target.value)} />
        {fields.length > 0 && (
          <button type="button" className="btn px-2 text-xs" onClick={() => { setTyping(false); if (!known) onChange(''); }}>
            Lista
          </button>
        )}
      </div>
    );
  }
  return (
    <select
      className="input"
      value={value}
      onChange={(e) => {
        if (e.target.value === CUSTOM) setTyping(true);
        else if (e.target.value === '=') {
          setTyping(true);
          onChange('=');
        } else onChange(e.target.value);
      }}
    >
      <option value="">{empty ?? 'Escolha o campo'}</option>
      {fields.map((f) => (
        <option key={f.path} value={f.path}>
          {f.path.replace(/\$pai\./g, '↑ ')} {f.example && `(${short(f.example)})`}
        </option>
      ))}
      {fixed && <option value="=">{fixed}</option>}
      <option value={CUSTOM}>Digitar o caminho…</option>
    </select>
  );
}

function ValueRow({ rule, onChange, onRemove, fields, byName }: { rule: ValueRule; onChange: (r: ValueRule) => void; onRemove?: () => void; fields: FieldInfo[]; byName: boolean }) {
  const kind = valueKind(rule);
  const custom = kind.startsWith('custom:');
  return (
    <div className="mb-2 flex flex-wrap items-start gap-2">
      <div className="min-w-[180px] flex-1">
        {byName ? (
          <input className="input" value={rule.path} placeholder="Nome que vem no dado (ex.: consumo)" onChange={(e) => onChange({ ...rule, path: e.target.value })} />
        ) : (
          <FieldPicker value={rule.path} onChange={(path) => onChange({ ...rule, path })} fields={fields} />
        )}
      </div>
      <select
        className="input w-auto min-w-[190px] flex-1"
        value={custom ? 'custom' : kind}
        onChange={(e) => {
          if (e.target.value === 'custom') return onChange({ ...rule, factor: '0,01' });
          const k = VALUE_KINDS.find((x) => x.key === e.target.value)!;
          onChange({ path: rule.path, metric: k.metric, factor: k.factor, unit: k.unit });
        }}
      >
        {VALUE_KINDS.map((k) => (
          <option key={k.key} value={k.key}>
            {k.label}
          </option>
        ))}
        <option value="custom">Outra escala (pulsos, fator próprio)</option>
      </select>
      {custom && (
        <>
          <select className="input w-auto" value={rule.metric} onChange={(e) => onChange({ ...rule, metric: e.target.value, unit: VALUE_KINDS.find((k) => k.metric === e.target.value)?.unit })}>
            {[...new Set(VALUE_KINDS.map((k) => k.metric))].map((m) => (
              <option key={m} value={m}>
                {metricLabel[m] ?? m}
              </option>
            ))}
          </select>
          <input className="input w-28" title="Multiplicador" value={String(rule.factor ?? '')} placeholder="× 0,01" onChange={(e) => onChange({ ...rule, factor: e.target.value })} />
        </>
      )}
      {onRemove && (
        <button type="button" className="btn px-2.5" title="Remover" aria-label="Remover" onClick={onRemove}>
          <Trash2 size={14} />
        </button>
      )}
    </div>
  );
}

/** Mapeamento dos campos com prévia ao vivo do que vai entrar no sistema. */
export function MappingEditor({ map, onChange, sample, topic, deviceId, timezone, isSheet }: { map: ConnectorMap; onChange: (m: ConnectorMap) => void; sample: unknown; topic?: string; deviceId?: string; timezone?: string; isSheet?: boolean }) {
  const [draft, setDraft] = useState({ map, sample });
  useEffect(() => {
    const t = setTimeout(() => setDraft({ map, sample }), 400);
    return () => clearTimeout(t);
  }, [map, sample]);
  const has = draft.sample !== undefined && draft.sample !== null;
  const { data, error, isFetching } = useQuery({
    queryKey: ['connector-preview', draft, topic, deviceId, timezone],
    queryFn: () => api.post<PreviewResponse>('/admin/connectors/preview', { sample: draft.sample, map: cleanMap(draft.map) ?? { list: draft.map.list }, topic, deviceId, timezone: timezone || undefined }),
    enabled: has,
    placeholderData: (prev) => prev,
    retry: false,
  });
  const fields: FieldInfo[] = [
    ...(data?.fields ?? []),
    ...(topic ? topic.split('/').map((p, i) => ({ path: `$topico.${i}`, example: p })) : []),
    ...(deviceId ? [{ path: '$dispositivo', example: deviceId }] : []),
  ];
  const set = (patch: Partial<ConnectorMap>) => onChange({ ...map, ...patch });
  const byName = map.metricField !== undefined;
  const alarms = map.alarms ?? [];
  const setAlarm = (i: number, patch: Partial<AlarmRule>) => set({ alarms: alarms.map((a, j) => (j === i ? { ...a, ...patch } : a)) });
  const result = data?.result;

  return (
    <>
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <Field label="Identificação do medidor" hint="Número de série, chassi ou código. Precisa ser único.">
          <FieldPicker value={map.deviceId} onChange={(deviceId) => set({ deviceId })} fields={fields} />
        </Field>
        <Field label="Nome do medidor (opcional)">
          <FieldPicker value={map.deviceName ?? ''} onChange={(deviceName) => set({ deviceName })} fields={fields} empty="Usar a identificação" />
        </Field>
        <Field label="Data da leitura" hint={map.time?.startsWith('=') ? 'Escreva a data depois do sinal de igual. Ex.: =27/05/2026 10:00' : undefined}>
          <FieldPicker value={map.time ?? ''} onChange={(time) => set({ time })} fields={fields} empty={isSheet ? 'Usar a hora da importação' : 'Usar a hora de chegada'} fixed="Mesma data para todas…" />
        </Field>
        <Field label="Hora, se vier separada (opcional)">
          <FieldPicker value={map.timeOfDay ?? ''} onChange={(timeOfDay) => set({ timeOfDay })} fields={fields} empty="A data já traz a hora" />
        </Field>
      </div>

      <div className="label">Valores medidos</div>
      <p className="mb-2 text-xs text-ink-3">A leitura precisa ser a acumulada, a que aparece no visor. Consumo do período não serve: o sistema calcula o consumo pela diferença.</p>
      {byName && (
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
          <Field label="Campo com o nome da medição">
            <FieldPicker value={map.metricField ?? ''} onChange={(metricField) => set({ metricField })} fields={fields} />
          </Field>
          <Field label="Campo com o valor">
            <FieldPicker value={map.valueField ?? ''} onChange={(valueField) => set({ valueField })} fields={fields} />
          </Field>
        </div>
      )}
      {map.values.map((v, i) => (
        <ValueRow
          key={i}
          rule={v}
          byName={byName}
          fields={fields}
          onChange={(r) => set({ values: map.values.map((x, j) => (j === i ? r : x)) })}
          onRemove={map.values.length > 1 ? () => set({ values: map.values.filter((_, j) => j !== i) }) : undefined}
        />
      ))}
      <button type="button" className="btn mb-4 text-xs" onClick={() => set({ values: [...map.values, { path: '', metric: 'battery', unit: '%' }] })}>
        <Plus size={13} /> Outro valor
      </button>

      <details className="mb-4 rounded-lg border border-line px-3 py-2 text-sm">
        <summary className="cursor-pointer font-medium text-ink-2">Alarmes, localização e formatos</summary>
        <div className="mt-3">
          <div className="label">Alarmes do equipamento</div>
          {alarms.map((a, i) => (
            <div key={i} className="mb-2 flex flex-wrap items-start gap-2">
              <div className="min-w-[160px] flex-1">
                <FieldPicker value={a.path} onChange={(path) => setAlarm(i, { path })} fields={fields} />
              </div>
              <input className="input w-36" value={a.equals ?? ''} placeholder="igual a (opcional)" onChange={(e) => setAlarm(i, { equals: e.target.value })} />
              <input className="input w-44" value={a.message} placeholder="Aviso (ex.: Vazamento)" onChange={(e) => setAlarm(i, { message: e.target.value })} />
              <select className="input w-auto" value={a.severity} onChange={(e) => setAlarm(i, { severity: e.target.value as AlarmRule['severity'] })}>
                <option value="info">Informativo</option>
                <option value="warning">Atenção</option>
                <option value="critical">Crítico</option>
              </select>
              <button type="button" className="btn px-2.5" aria-label="Remover alarme" onClick={() => set({ alarms: alarms.filter((_, j) => j !== i) })}>
                <Trash2 size={14} />
              </button>
            </div>
          ))}
          <button type="button" className="btn mb-4 text-xs" onClick={() => set({ alarms: [...alarms, { path: '', message: '', severity: 'warning' }] })}>
            <Plus size={13} /> Alarme
          </button>
          <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
            <Field label="Onde fica a lista de leituras" hint="Vazio = o próprio dado. * percorre uma lista dentro de outra.">
              <input className="input font-mono text-xs" list="connector-lists" value={map.list} onChange={(e) => set({ list: e.target.value })} />
              <datalist id="connector-lists">{data?.lists.map((l) => <option key={l} value={l} />)}</datalist>
            </Field>
            <Field label="Como vêm as medições">
              <select className="input" value={byName ? 'long' : 'wide'} onChange={(e) => set(e.target.value === 'long' ? { metricField: '', valueField: '' } : { metricField: undefined, valueField: undefined })}>
                <option value="wide">Um campo para cada valor</option>
                <option value="long">Uma linha para cada valor, com o nome dele</option>
              </select>
            </Field>
            <Field label="Decimais">
              <select className="input" value={map.decimal ?? 'auto'} onChange={(e) => set({ decimal: e.target.value as ConnectorMap['decimal'] })}>
                <option value="auto">Detectar</option>
                <option value="comma">Vírgula (1.234,5)</option>
                <option value="point">Ponto (1,234.5)</option>
              </select>
            </Field>
            <Field label="Datas com barra">
              <select className="input" value={map.timeFormat ?? 'auto'} onChange={(e) => set({ timeFormat: e.target.value as ConnectorMap['timeFormat'] })}>
                <option value="auto">Dia/mês/ano</option>
                <option value="mdy">Mês/dia/ano</option>
              </select>
            </Field>
            <Field label="Tipo de equipamento">
              <select className="input" value={map.deviceKind ?? ''} onChange={(e) => set({ deviceKind: (e.target.value || undefined) as ConnectorMap['deviceKind'] })}>
                <option value="">Detectar pelo valor</option>
                <option value="meter">Medidor</option>
                <option value="reservoir">Sensor de reservatório</option>
              </select>
            </Field>
            <Field label="Endereço">
              <FieldPicker value={map.address ?? ''} onChange={(address) => set({ address })} fields={fields} empty="Não vem" />
            </Field>
            <Field label="Latitude">
              <FieldPicker value={map.latitude ?? ''} onChange={(latitude) => set({ latitude })} fields={fields} empty="Não vem" />
            </Field>
            <Field label="Longitude">
              <FieldPicker value={map.longitude ?? ''} onChange={(longitude) => set({ longitude })} fields={fields} empty="Não vem" />
            </Field>
          </div>
        </div>
      </details>

      {has && (
        <div className="mb-4 rounded-xl border border-line">
          <div className="flex items-center justify-between border-b border-line px-4 py-2.5 text-sm font-medium">
            O que vai entrar no sistema
            {result && <Tag tone={result.readings ? 'good' : 'warning'}>{result.readings} leitura(s) de {result.devices} medidor(es)</Tag>}
          </div>
          {error ? (
            <div className="px-4 py-3 text-sm text-critical">{(error as Error).message}</div>
          ) : !result ? (
            isFetching ? <Spinner /> : null
          ) : (
            <>
              {result.warnings.map((w) => (
                <div key={w} className="flex gap-2 px-4 pt-2 text-xs text-warning">
                  <TriangleAlert size={14} className="shrink-0" /> {w}
                </div>
              ))}
              {result.alarms.length > 0 && <div className="px-4 pt-2 text-xs text-ink-2">Alarmes: {result.alarms.map((a) => `${a.message} (${a.externalDeviceId})`).join(', ')}</div>}
              {result.items.length > 0 && (
                <div className="max-h-56 overflow-auto">
                  <table className="table text-sm">
                    <thead>
                      <tr>
                        <th>Medidor</th>
                        <th>Data</th>
                        <th>Medição</th>
                        <th className="text-right">Valor</th>
                      </tr>
                    </thead>
                    <tbody>
                      {result.items.map((x, i) => (
                        <tr key={i}>
                          <td>
                            {x.externalDeviceId}
                            {x.name && <div className="text-xs text-ink-3">{x.name}</div>}
                          </td>
                          <td className="whitespace-nowrap">{dateTime(x.time)}</td>
                          <td>{metricLabel[x.metric] ?? x.metric}</td>
                          <td className="tabular whitespace-nowrap text-right">
                            {x.value.toLocaleString('pt-BR', { maximumFractionDigits: 4 })} {x.unit === 'm3' ? 'm³' : x.unit}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      )}
    </>
  );
}
