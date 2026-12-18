import { useMutation, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Download, FileSpreadsheet, TriangleAlert } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { guessUnit, rowsFromSheet, TEMPLATE_HEADER, type MeterAssignResult, type MeterAssignRow } from '../lib/meterImport';
import { useConnections, useDevices, useMeters } from '../lib/queries';
import { readSheet, toCsv } from '../lib/sheet';
import type { Device } from '../lib/types';
import { useCondos } from '../pages/Condominiums';
import { Field, Modal, Spinner, Tag, useToast } from './ui';

const NEW = '__new__';

function useAssign() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { rows: MeterAssignRow[]; dryRun?: boolean }) => api.post<MeterAssignResult>('/admin/meters/assign', body),
    onSuccess: (_r, v) => {
      if (v.dryRun) return;
      for (const k of ['meters', 'condos', 'devices', 'units']) void qc.invalidateQueries({ queryKey: [k] });
      void qc.invalidateQueries({ predicate: (q) => String(q.queryKey[0]).startsWith('condo') });
    },
  });
}

/** Escolha de condomínio existente ou novo (pelo nome). */
function CondoChoice({ value, onChange, newName, onNewName, allowNone }: { value: string; onChange: (v: string) => void; newName: string; onNewName: (v: string) => void; allowNone?: string }) {
  const { data: condos } = useCondos();
  return (
    <div className="flex flex-wrap gap-2">
      <select className="input max-w-sm" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">{allowNone ?? 'Escolha o condomínio'}</option>
        {condos?.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        <option value={NEW}>+ Novo condomínio…</option>
      </select>
      {value === NEW && <input className="input max-w-sm" autoFocus placeholder="Nome do condomínio" value={newName} onChange={(e) => onNewName(e.target.value)} />}
    </div>
  );
}

function condoFields(value: string, newName: string): Pick<MeterAssignRow, 'condominiumId' | 'condominiumName'> {
  if (value === NEW) return newName.trim() ? { condominiumName: newName.trim() } : {};
  return value ? { condominiumId: value } : {};
}

function ResultSummary({ r }: { r: MeterAssignResult }) {
  const parts = [
    r.created && `${r.created} ${r.created === 1 ? 'medidor novo' : 'medidores novos'}`,
    r.updated && `${r.updated} ${r.updated === 1 ? 'atualizado' : 'atualizados'}`,
    r.unchanged && `${r.unchanged} sem mudança`,
    r.condosCreated && `${r.condosCreated} ${r.condosCreated === 1 ? 'condomínio novo' : 'condomínios novos'}`,
    r.unitsCreated && `${r.unitsCreated} ${r.unitsCreated === 1 ? 'unidade nova' : 'unidades novas'}`,
  ].filter(Boolean);
  return (
    <div className={r.errors ? 'rounded-lg bg-warning/10 p-3 text-sm' : 'rounded-lg bg-good/10 p-3 text-sm'}>
      <div className="flex items-center gap-2 font-medium">
        {r.errors ? <TriangleAlert size={16} className="text-warning" /> : <CheckCircle2 size={16} className="text-good" />}
        {r.dryRun ? 'Prévia: ' : ''}
        {parts.join(' · ') || 'Nada a fazer'}
        {r.errors ? ` · ${r.errors} com problema` : ''}
      </div>
    </div>
  );
}

const statusTag: Record<MeterAssignResult['rows'][number]['status'], { label: string; tone?: 'accent' | 'good' | 'muted' }> = {
  create: { label: 'Novo', tone: 'good' },
  update: { label: 'Atualiza', tone: 'accent' },
  unchanged: { label: 'Igual', tone: 'muted' },
  error: { label: 'Erro' },
};

function ResultTable({ r }: { r: MeterAssignResult }) {
  const rows = [...r.rows].sort((a, b) => Number(b.status === 'error') - Number(a.status === 'error'));
  return (
    <div className="mt-3 max-h-[40vh] overflow-auto rounded-lg border border-line">
      <table className="table text-sm">
        <thead>
          <tr>
            <th>Linha</th>
            <th>Situação</th>
            <th>Medidor</th>
            <th>Condomínio · unidade</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((x) => (
            <tr key={x.line}>
              <td className="tabular text-ink-3">{x.line}</td>
              <td>
                <Tag tone={statusTag[x.status].tone}>{statusTag[x.status].label}</Tag>
              </td>
              <td>
                {x.status === 'error' ? (
                  <span className="text-critical">{x.message}</span>
                ) : (
                  <>
                    <div className="font-medium">{x.meterCode}</div>
                    <div className="text-xs text-ink-3">{x.meterName}</div>
                  </>
                )}
              </td>
              <td className="text-ink-2">
                {x.condominium ? (
                  <>
                    {x.condominium}
                    {x.newCondominium && <span className="text-xs text-good"> (novo)</span>} · {x.unit}
                    {x.newUnit && <span className="text-xs text-good"> (nova)</span>}
                  </>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ------------------------------------------------------------------ dispositivos das integrações

interface DevRow {
  checked: boolean;
  block: string;
  unit: string;
  main: boolean;
}

/**
 * Transforma os dispositivos que chegaram das integrações (ex.: inventário da GroupLink) em medidores
 * de um condomínio, de uma vez: escolhe o condomínio, confere bloco/unidade e associa.
 */
export function AddDevicesModal({ onClose, condominiumId }: { onClose: () => void; condominiumId?: string }) {
  const { data: devices, isLoading } = useDevices();
  const { data: conns } = useConnections();
  const { data: meters } = useMeters();
  const assign = useAssign();
  const toast = useToast();
  const [conn, setConn] = useState('');
  const [onlyFree, setOnlyFree] = useState(true);
  const [q, setQ] = useState('');
  const [condo, setCondo] = useState(condominiumId ?? '');
  const [newName, setNewName] = useState('');
  const [edits, setEdits] = useState<Record<string, Partial<DevRow>>>({});
  const [result, setResult] = useState<MeterAssignResult | null>(null);

  const meterByDevice = useMemo(() => new Map((meters ?? []).filter((m) => m.deviceId).map((m) => [m.deviceId!, m])), [meters]);
  const list = useMemo(
    () =>
      (devices ?? []).filter((d) => {
        if (d.kind === 'reservoir' || d.kind === 'gateway') return false;
        if (conn && d.connectionId !== conn) return false;
        const m = meterByDevice.get(d.id);
        if (onlyFree && m?.condominiumId) return false;
        return !q || `${d.name} ${d.externalId}`.toLowerCase().includes(q.toLowerCase());
      }),
    [devices, conn, onlyFree, q, meterByDevice],
  );
  const rowOf = (d: Device): DevRow => {
    const g = guessUnit(d.name);
    return { checked: true, block: g.block, unit: g.unit, main: /\bgeral\b/i.test(d.name), ...edits[d.id] };
  };
  const set = (id: string, patch: Partial<DevRow>) => setEdits((e) => ({ ...e, [id]: { ...e[id], ...patch } }));
  const selected = list.filter((d) => rowOf(d).checked);
  const allChecked = list.length > 0 && selected.length === list.length;
  const target = condoFields(condo, newName);
  const canSave = selected.length > 0 && (target.condominiumId || target.condominiumName) && !assign.isPending;

  const save = () =>
    assign.mutate(
      {
        rows: selected.map((d) => {
          const r = rowOf(d);
          return { deviceId: d.id, ...target, block: r.block || undefined, unit: r.unit || undefined, mainMeter: r.main || undefined };
        }),
      },
      {
        onSuccess: (r) => {
          setResult(r);
          if (!r.errors) toast(`${r.created + r.updated + r.unchanged} medidores associados`);
        },
        onError: (e) => toast((e as Error).message, 'error'),
      },
    );

  return (
    <Modal
      title="Adicionar dispositivos das integrações"
      open
      onClose={onClose}
      wide="xl"
      footer={
        result ? (
          <button className="btn btn-primary" onClick={onClose}>
            Fechar
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn btn-primary" disabled={!canSave} onClick={save}>
              Associar {selected.length} {selected.length === 1 ? 'medidor' : 'medidores'}
            </button>
          </>
        )
      }
    >
      {result ? (
        <>
          <ResultSummary r={result} />
          <ResultTable r={result} />
        </>
      ) : (
        <>
          <p className="mb-4 text-sm text-ink-2">
            Cada dispositivo vira um medidor (se ainda não for) e entra na unidade do condomínio. Bloco e unidade vêm do nome do dispositivo quando dá para reconhecer;
            em branco, a unidade leva o nome do dispositivo e pode ser renomeada depois.
          </p>
          <Field label="Condomínio">
            <CondoChoice value={condo} onChange={setCondo} newName={newName} onNewName={setNewName} />
          </Field>
          <div className="mb-3 flex flex-wrap items-center gap-3">
            <input className="input h-9 max-w-xs" placeholder="Filtrar por nome ou ID" value={q} onChange={(e) => setQ(e.target.value)} />
            <select className="input h-9 max-w-[240px]" value={conn} onChange={(e) => setConn(e.target.value)}>
              <option value="">Todas as integrações</option>
              {conns?.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={onlyFree} onChange={(e) => setOnlyFree(e.target.checked)} /> Só os que ainda não estão em um condomínio
            </label>
            <span className="ml-auto text-xs text-ink-3">
              {selected.length} de {list.length} selecionados
            </span>
          </div>
          {isLoading ? (
            <Spinner />
          ) : !list.length ? (
            <div className="rounded-lg bg-surface-2 p-4 text-sm text-ink-2">Nenhum dispositivo para associar com esses filtros.</div>
          ) : (
            <div className="max-h-[45vh] overflow-auto rounded-lg border border-line">
              <table className="table text-sm">
                <thead>
                  <tr>
                    <th className="w-8">
                      <input type="checkbox" checked={allChecked} onChange={(e) => list.forEach((d) => set(d.id, { checked: e.target.checked }))} aria-label="Selecionar todos" />
                    </th>
                    <th>Dispositivo</th>
                    <th>Hoje</th>
                    <th className="w-36">Bloco / torre</th>
                    <th className="w-32">Unidade</th>
                    <th title="Medidor geral (entrada do condomínio)">Geral</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((d) => {
                    const r = rowOf(d);
                    const m = meterByDevice.get(d.id);
                    return (
                      <tr key={d.id} className={r.checked ? '' : 'opacity-50'}>
                        <td>
                          <input type="checkbox" checked={r.checked} onChange={(e) => set(d.id, { checked: e.target.checked })} />
                        </td>
                        <td>
                          <div className="font-medium">{d.name}</div>
                          <div className="text-xs text-ink-3">{d.externalId}</div>
                        </td>
                        <td className="text-xs text-ink-2">{m ? (m.condominiumName ? `${m.condominiumName} · ${m.unitLabel}` : `Medidor ${m.code}`) : 'Só dispositivo'}</td>
                        <td>
                          <input className="input h-8" value={r.block} onChange={(e) => set(d.id, { block: e.target.value })} placeholder="—" />
                        </td>
                        <td>
                          <input className="input h-8" value={r.unit} onChange={(e) => set(d.id, { unit: e.target.value })} placeholder={r.main ? 'Geral' : 'nome'} />
                        </td>
                        <td className="text-center">
                          <input type="checkbox" checked={r.main} onChange={(e) => set(d.id, { main: e.target.checked })} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ planilha

function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Cadastro/associação de medidores por planilha (.xlsx ou .csv), com prévia antes de gravar. */
export function ImportMetersModal({ onClose }: { onClose: () => void }) {
  const { data: devices } = useDevices();
  const { data: meters } = useMeters();
  const assign = useAssign();
  const toast = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [condo, setCondo] = useState('');
  const [newName, setNewName] = useState('');
  const [fileName, setFileName] = useState('');
  const [parsed, setParsed] = useState<ReturnType<typeof rowsFromSheet> | null>(null);
  const [preview, setPreview] = useState<MeterAssignResult | null>(null);
  const [done, setDone] = useState<MeterAssignResult | null>(null);
  const [readError, setReadError] = useState('');

  const target = condoFields(condo, newName);
  const finalRows = (p: NonNullable<typeof parsed>) => p.rows.map((r) => (r.condominiumName || r.condominiumId ? r : { ...r, ...target }));

  const runPreview = (p: NonNullable<typeof parsed>) => {
    if (p.problems.length || !p.rows.length) return setPreview(null);
    assign.mutate({ rows: finalRows(p), dryRun: true }, { onSuccess: setPreview, onError: (e) => toast((e as Error).message, 'error') });
  };

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setFileName(f.name);
    setReadError('');
    setPreview(null);
    try {
      const p = rowsFromSheet(await readSheet(f));
      setParsed(p);
      runPreview(p);
    } catch (e) {
      setParsed(null);
      setReadError((e as Error).message);
    }
  };

  const confirm = () =>
    parsed &&
    assign.mutate(
      { rows: finalRows(parsed) },
      {
        onSuccess: (r) => {
          setDone(r);
          toast(`Planilha importada: ${r.created} novos, ${r.updated} atualizados`);
        },
        onError: (e) => toast((e as Error).message, 'error'),
      },
    );

  const templateWithDevices = () => {
    const meterByDevice = new Map((meters ?? []).filter((m) => m.deviceId).map((m) => [m.deviceId!, m]));
    const rows = (devices ?? [])
      .filter((d) => d.kind !== 'reservoir' && d.kind !== 'gateway')
      .map((d) => {
        const m = meterByDevice.get(d.id);
        const g = guessUnit(d.name);
        return [d.externalId, m?.code ?? '', m?.name ?? d.name, m?.utility === 'energy' ? 'energia' : m?.utility === 'gas' ? 'gás' : 'água', m?.condominiumName ?? '', g.block, g.unit, m?.settings?.mainMeter ? 'sim' : ''];
      });
    download('medidores-sigmapi.csv', toCsv([TEMPLATE_HEADER, ...rows]));
  };

  const missingCondo = parsed && !parsed.hasCondoColumn && !target.condominiumId && !target.condominiumName;

  return (
    <Modal
      title="Importar medidores por planilha"
      open
      onClose={onClose}
      wide="xl"
      footer={
        done ? (
          <button className="btn btn-primary" onClick={onClose}>
            Fechar
          </button>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cancelar
            </button>
            <button className="btn btn-primary" disabled={!preview || assign.isPending || preview.created + preview.updated === 0} onClick={confirm}>
              {preview ? `Importar ${preview.created + preview.updated} medidores` : 'Importar'}
            </button>
          </>
        )
      }
    >
      {done ? (
        <>
          <ResultSummary r={done} />
          <ResultTable r={done} />
        </>
      ) : (
        <>
          <div className="mb-4 rounded-lg bg-surface-2 p-3 text-sm text-ink-2">
            <div className="mb-2">
              Uma linha por medidor. Colunas reconhecidas: <b>dispositivo</b> (id na integração, ex.: o device_id da GroupLink), <b>codigo</b>, <b>nome</b>, <b>tipo</b> (água, energia,
              gás), <b>condominio</b>, <b>bloco</b>, <b>unidade</b> e <b>medidor_geral</b> (sim). Precisa de dispositivo ou código; o resto é opcional. Condomínio e unidade que não
              existirem são criados.
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="btn h-8" onClick={templateWithDevices}>
                <Download size={14} /> Planilha com os dispositivos das integrações
              </button>
              <button className="btn btn-ghost h-8" onClick={() => download('modelo-medidores.csv', toCsv([TEMPLATE_HEADER, ['128432', '', 'Apto 101', 'água', 'East Side Méier', 'Bloco A', '101', '']]))}>
                <Download size={14} /> Modelo vazio
              </button>
            </div>
          </div>
          <Field label="Condomínio das linhas sem a coluna condomínio" hint="Útil quando a planilha inteira é de um condomínio só.">
            <CondoChoice
              value={condo}
              onChange={(v) => {
                setCondo(v);
                setPreview(null);
              }}
              newName={newName}
              onNewName={(v) => {
                setNewName(v);
                setPreview(null);
              }}
              allowNone="Usar a coluna da planilha"
            />
          </Field>
          <input ref={fileRef} type="file" accept=".xlsx,.csv,.txt" className="hidden" onChange={(e) => void onFile(e.target.files?.[0])} />
          <div className="flex flex-wrap items-center gap-3">
            <button className="btn" onClick={() => fileRef.current?.click()}>
              <FileSpreadsheet size={15} /> {fileName ? 'Trocar arquivo' : 'Escolher planilha (.xlsx ou .csv)'}
            </button>
            {fileName && <span className="text-sm text-ink-2">{fileName}</span>}
            {parsed && !preview && !assign.isPending && !parsed.problems.length && (
              <button className="btn btn-ghost" onClick={() => runPreview(parsed)}>
                Ver prévia
              </button>
            )}
          </div>
          {readError && <div className="mt-3 text-sm text-critical">{readError}</div>}
          {parsed?.problems.map((p) => (
            <div key={p} className="mt-3 text-sm text-critical">
              {p}
            </div>
          ))}
          {parsed && parsed.ignored.length > 0 && <div className="mt-2 text-xs text-ink-3">Colunas ignoradas: {parsed.ignored.join(', ')}</div>}
          {missingCondo && <div className="mt-2 text-xs text-warning">A planilha não tem coluna de condomínio: escolha acima, senão os medidores ficam sem condomínio.</div>}
          {assign.isPending && <Spinner label="Conferindo a planilha…" />}
          {preview && (
            <div className="mt-4">
              <ResultSummary r={preview} />
              <ResultTable r={preview} />
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
