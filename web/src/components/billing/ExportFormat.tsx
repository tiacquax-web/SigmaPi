import { useQuery } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Plus, Upload, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { BillingTemplate, EXPORT_COLUMNS, ExportColumn, ExportColumnDef, refLabel } from '../../lib/billing';
import { ExportSettings, formatFromFile, READY_FORMATS } from '../../lib/exportFormat';
import type { Condominium } from '../../lib/types';
import { Card, Field, useToast } from '../ui';
import { Check } from './RulesView';

interface Preview {
  sample: boolean;
  reference: string;
  total: number;
  rows: string[][];
  error: string | null;
}

/** Formato do arquivo da administradora: modelo pronto, arquivo-modelo enviado ou montado à mão, com prévia. */
export function ExportFormat({ condo, t, set }: { condo: Condominium; t: BillingTemplate; set: (patch: Partial<BillingTemplate>) => void }) {
  const toast = useToast();
  const file = useRef<HTMLInputElement>(null);
  const [note, setNote] = useState('');
  const { data: saved = [] } = useQuery({ queryKey: ['billing-template', 'formats'], queryFn: () => api.get<{ name: string; settings: ExportSettings }[]>('/admin/billing/export-formats') });
  const cols = t.exportColumns;
  const fixed = t.exportFormat === 'fixo';
  const text = t.exportFormat === 'csv' || t.exportFormat === 'txt';
  const setCols = (exportColumns: ExportColumnDef[]) => set({ exportColumns });
  const patch = (i: number, p: Partial<ExportColumnDef>) => setCols(cols.map((c, j) => (j === i ? { ...c, ...p } : c)));
  const move = (i: number, by: number) => {
    const next = [...cols];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setCols(next);
  };
  const choose = (v: string) => {
    const [kind, i] = v.split(':');
    const f = kind === 'pronto' ? READY_FORMATS[Number(i)] : saved[Number(i)];
    if (!f) return;
    set(f.settings);
    setNote(kind === 'pronto' ? READY_FORMATS[Number(i)].note : '');
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    try {
      const format = await formatFromFile(f);
      set(format);
      const unknown = format.exportColumns.filter((c) => c.key === 'texto').map((c) => c.title || 'sem nome');
      setNote(unknown.length ? `Escolha o que vai em: ${unknown.join(', ')}. Sem escolha, a coluna sai vazia.` : 'Todas as colunas do arquivo foram reconhecidas. Confira a prévia antes de salvar.');
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  return (
    <Card title="Arquivo da administradora">
      <p className="mb-3 text-sm text-ink-2">Peça à administradora a planilha ou o arquivo de importação que o sistema dela gera (Superlógica, uCondo, Condomínio21 ou qualquer outro) e envie aqui: o SigmaPi copia as colunas, os nomes e a ordem.</p>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <button className="btn" onClick={() => file.current?.click()}>
          <Upload size={15} /> Enviar arquivo-modelo
        </button>
        <input
          ref={file}
          type="file"
          className="hidden"
          accept=".xlsx,.csv,.txt"
          aria-label="Arquivo-modelo da administradora"
          onChange={(e) => {
            void upload(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
        <select className="input w-auto max-w-full" aria-label="Usar um formato pronto" value="" onChange={(e) => choose(e.target.value)}>
          <option value="">Usar um formato pronto…</option>
          {saved.length > 0 && (
            <optgroup label="Já usados nesta empresa">
              {saved.map((f, i) => (
                <option key={f.name} value={`salvo:${i}`}>
                  {f.name}
                </option>
              ))}
            </optgroup>
          )}
          <optgroup label="Sistemas com formato público">
            {READY_FORMATS.map((f, i) => (
              <option key={f.name} value={`pronto:${i}`}>
                {f.name}
              </option>
            ))}
          </optgroup>
        </select>
      </div>
      {note && <p className="mb-4 rounded-lg border border-line bg-surface-2 px-3 py-2 text-sm">{note}</p>}
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Nome do formato" hint="Com nome, dá para reaproveitar em outros condomínios.">
          <input className="input" maxLength={60} placeholder="Ex.: sistema da administradora" value={t.exportName} onChange={(e) => set({ exportName: e.target.value })} />
        </Field>
        <Field label="Tipo de arquivo">
          <select className="input" value={t.exportFormat} onChange={(e) => set({ exportFormat: e.target.value as BillingTemplate['exportFormat'] })}>
            <option value="xlsx">Excel (.xlsx)</option>
            <option value="csv">CSV</option>
            <option value="txt">TXT com separador</option>
            <option value="fixo">TXT de posição fixa</option>
          </select>
        </Field>
        {text && (
          <Field label="Separador">
            <select className="input" value={t.exportSeparator} onChange={(e) => set({ exportSeparator: e.target.value as BillingTemplate['exportSeparator'] })}>
              <option value=";">Ponto e vírgula</option>
              <option value=",">Vírgula</option>
              <option value="|">Barra vertical</option>
              <option value="tab">Tabulação</option>
            </select>
          </Field>
        )}
        <Field label="Números">
          <select className="input" value={t.exportDecimal} onChange={(e) => set({ exportDecimal: e.target.value as BillingTemplate['exportDecimal'] })}>
            <option value=",">Com vírgula: 146,15</option>
            <option value=".">Com ponto: 146.15</option>
            <option value="centavos">Sem separador: 14615</option>
          </select>
        </Field>
        <Field label="Casas decimais do consumo">
          <select className="input" value={t.exportVolumeDigits} onChange={(e) => set({ exportVolumeDigits: Number(e.target.value) as BillingTemplate['exportVolumeDigits'] })}>
            {[3, 2, 1, 0].map((n) => (
              <option key={n} value={n}>
                {n === 0 ? 'Nenhuma: 12' : `${n}: ${(12.345).toFixed(n).replace('.', ',')}`}
              </option>
            ))}
          </select>
        </Field>
        {t.exportFormat !== 'xlsx' && (
          <Field label="Acentos" hint="Troque se os acentos chegarem errados no outro sistema.">
            <select className="input" value={t.exportEncoding} onChange={(e) => set({ exportEncoding: e.target.value as BillingTemplate['exportEncoding'] })}>
              <option value="auto">Automático</option>
              <option value="utf8">UTF-8</option>
              <option value="latin1">Latin-1 (Windows)</option>
            </select>
          </Field>
        )}
        {cols.some((c) => c.key === 'descricao') && (
          <Field label="Texto da coluna Descrição">
            <input className="input" maxLength={150} value={t.exportDescription} onChange={(e) => set({ exportDescription: e.target.value })} />
          </Field>
        )}
      </div>
      {!fixed && <Check on={t.exportHeader} onChange={(v) => set({ exportHeader: v })} title="Nome das colunas na primeira linha" />}
      {!fixed && t.exportIntro.length > 0 && (
        <p className="mb-3 flex flex-wrap items-center gap-2 text-sm text-ink-2">
          {t.exportIntro.length === 1 ? 'Uma linha copiada do modelo vem' : `${t.exportIntro.length} linhas copiadas do modelo vêm`} antes do cabeçalho.
          <button className="btn btn-ghost" onClick={() => set({ exportIntro: [] })}>
            Tirar
          </button>
        </p>
      )}
      <span className="label">Colunas, na ordem do arquivo</span>
      <ul className="divide-y divide-line rounded-lg border border-line">
        {cols.map((c, i) => {
          const name = c.title || EXPORT_COLUMNS[c.key];
          return (
            <li key={i} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="w-5 text-xs text-ink-3">{i + 1}</span>
              {!fixed && <input className="input h-9 min-w-0 flex-1 basis-32" aria-label={`Nome da coluna ${i + 1}`} maxLength={100} placeholder={c.key === 'texto' ? 'sem nome' : c.key} value={c.title ?? ''} onChange={(e) => patch(i, { title: e.target.value })} />}
              <select className="input h-9 min-w-0 flex-1 basis-40" aria-label={`Conteúdo da coluna ${i + 1}`} value={c.key} onChange={(e) => patch(i, { key: e.target.value as ExportColumn })}>
                {(Object.keys(EXPORT_COLUMNS) as ExportColumn[]).map((k) => (
                  <option key={k} value={k}>
                    {EXPORT_COLUMNS[k]}
                  </option>
                ))}
              </select>
              {c.key === 'texto' && <input className="input h-9 min-w-0 flex-1 basis-32" aria-label={`Texto fixo da coluna ${i + 1}`} maxLength={150} placeholder="Texto igual em todas as linhas" value={c.text ?? ''} onChange={(e) => patch(i, { text: e.target.value })} />}
              {fixed && (
                <label className="flex items-center gap-1.5 text-xs text-ink-3">
                  posições
                  <input className="input h-9 w-20" type="number" min={1} max={200} value={c.width || ''} onChange={(e) => patch(i, { width: Number(e.target.value) })} />
                </label>
              )}
              <span className="flex">
                <button className="btn btn-ghost p-1.5" aria-label={`Subir ${name}`} disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowUp size={14} />
                </button>
                <button className="btn btn-ghost p-1.5" aria-label={`Descer ${name}`} disabled={i === cols.length - 1} onClick={() => move(i, 1)}>
                  <ArrowDown size={14} />
                </button>
                <button className="btn btn-ghost p-1.5" aria-label={`Tirar ${name}`} disabled={cols.length === 1} onClick={() => setCols(cols.filter((_, j) => j !== i))}>
                  <X size={14} />
                </button>
              </span>
            </li>
          );
        })}
      </ul>
      <button className="btn mt-3" disabled={cols.length >= 60} onClick={() => setCols([...cols, { key: (Object.keys(EXPORT_COLUMNS) as ExportColumn[]).find((k) => !cols.some((c) => c.key === k)) ?? 'texto', width: 12 }])}>
        <Plus size={15} /> Adicionar coluna
      </button>
      <PreviewTable condo={condo} t={t} />
    </Card>
  );
}

function PreviewTable({ condo, t }: { condo: Condominium; t: BillingTemplate }) {
  const body = JSON.stringify(t);
  const [sent, setSent] = useState(body);
  useEffect(() => {
    const id = setTimeout(() => setSent(body), 500);
    return () => clearTimeout(id);
  }, [body]);
  const ready = (JSON.parse(sent) as BillingTemplate).exportColumns.every((c) => c.width > 0);
  const { data, error } = useQuery({
    queryKey: ['billing-export-preview', condo.id, sent],
    enabled: ready,
    placeholderData: (old: Preview | undefined) => old,
    queryFn: () => api.post<Preview>(`/admin/condominiums/${condo.id}/billing/template/preview-export`, JSON.parse(sent)),
  });
  const problem = data?.error ?? (error as Error | null)?.message;
  if (!data && !problem) return null;
  return (
    <div className="mt-5">
      <span className="label">Prévia do arquivo</span>
      {problem ? (
        <p className="text-sm text-critical">{problem}</p>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-line">
            {t.exportFormat === 'fixo' ? (
              <pre className="px-3 py-2 text-xs">{data!.rows.map((r) => r.join('')).join('\n')}</pre>
            ) : (
              <table className="w-full whitespace-nowrap text-xs">
                <tbody>
                  {data!.rows.map((r, i) => (
                    <tr key={i} className="border-b border-line last:border-0">
                      {r.map((c, j) => (
                        <td key={j} className="px-3 py-1.5">
                          {c}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <p className="mt-1 text-xs text-ink-3">{data!.sample ? 'Dados de exemplo: este condomínio ainda não tem fechamento.' : `Fechamento de ${refLabel(data!.reference)}, com ${data!.total} unidades no arquivo.`}</p>
        </>
      )}
    </div>
  );
}
