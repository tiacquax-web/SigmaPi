import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Download, Upload } from 'lucide-react';
import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { dateTime, num } from '../lib/format';
import { matchSheet, parseReadingValue } from '../lib/manualReadings';
import { readSheet, toCsv } from '../lib/sheet';
import type { CondoConsumptionRow } from '../lib/types';
import { Field, Modal, useToast } from './ui';

/** "2026-11-25T03:00:00.000Z" → "2026-11-25T00:00" no horário local, para <input type="datetime-local">. */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * Leituras informadas pela administração (uma a uma ou por planilha), para completar o
 * início do ciclo enquanto a integração ainda não tem o histórico. Só administrador da empresa.
 */
export function ManualReadingsModal({
  condoId,
  condoName,
  rows,
  defaultTime,
  onClose,
}: {
  condoId: string;
  condoName: string;
  rows: CondoConsumptionRow[];
  defaultTime: string;
  onClose: () => void;
}) {
  const toast = useToast();
  const qc = useQueryClient();
  const [when, setWhen] = useState(toLocalInput(defaultTime));
  const [typed, setTyped] = useState<Record<string, string>>({});
  const [fromSheet, setFromSheet] = useState<Map<string, { value: number; time?: string }>>(new Map());
  const [sheetErrors, setSheetErrors] = useState<string[]>([]);
  const targets = useMemo(() => rows.map((r) => ({ meterId: r.meterId, medidor: r.medidor, bloco: r.bloco, unidade: r.unidade })), [rows]);

  const entries = useMemo(() => {
    const out: { meterId: string; time: string; value: number }[] = [];
    const base = new Date(when).toISOString();
    for (const r of rows) {
      const t = typed[r.meterId];
      const v = t !== undefined && t.trim() !== '' ? parseReadingValue(t) : null;
      if (v !== null && !Number.isNaN(v)) out.push({ meterId: r.meterId, time: base, value: v });
      else if (fromSheet.has(r.meterId)) {
        const s = fromSheet.get(r.meterId)!;
        out.push({ meterId: r.meterId, time: s.time ?? base, value: s.value });
      }
    }
    return out;
  }, [rows, typed, fromSheet, when]);
  const invalid = Object.values(typed).some((t) => t.trim() !== '' && Number.isNaN(parseReadingValue(t)));

  const save = useMutation({
    mutationFn: () => api.post<{ received: number; saved: number; errors: string[] }>(`/admin/condominiums/${condoId}/manual-readings`, { readings: entries }),
    onSuccess: (r) => {
      toast(`${r.saved} de ${r.received} leituras gravadas${r.errors.length ? `. ${r.errors.slice(0, 2).join('; ')}` : ''}`, r.errors.length ? 'error' : undefined);
      void qc.invalidateQueries();
      if (!r.errors.length) onClose();
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });

  const downloadTemplate = () => {
    const csv = toCsv([
      ['apartamento', 'medidor', 'data_hora', 'valor', 'leitura_atual'],
      ...rows.map((r) => [`${r.bloco}/${r.unidade}`, r.medidor, '', '', r.leitura_inicial === null ? '' : String(r.leitura_inicial).replace('.', ',')]),
    ]);
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    a.download = `leituras-${condoName.replace(/[^\w-]+/g, '-')}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <Modal
      title="Ajustar leituras"
      open
      wide
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!entries.length || invalid || save.isPending} onClick={() => save.mutate()}>
            Gravar {entries.length ? `${entries.length} leitura${entries.length > 1 ? 's' : ''}` : ''}
          </button>
        </>
      }
    >
      <p className="mb-3 text-sm text-ink-2">
        Informe a leitura do visor de cada medidor (ex.: a leitura inicial do ciclo, antes da integração começar a enviar). Ela entra no histórico como leitura manual e
        substitui outra que exista no mesmo horário. Deixe em branco os que não quiser alterar.
      </p>
      <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
        <Field label="Data e hora da leitura" hint="Vale para as leituras digitadas e para as linhas da planilha sem data.">
          <input type="datetime-local" className="input" value={when} onChange={(e) => setWhen(e.target.value)} />
        </Field>
        <Field label="Planilha (CSV ou Excel)" hint="Colunas: apartamento ou medidor, valor e, se quiser, data_hora.">
          <div className="flex gap-2">
            <label className="btn cursor-pointer">
              <Upload size={14} /> Carregar
              <input
                type="file"
                accept=".csv,.xlsx,text/csv"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    const m = matchSheet(await readSheet(file), targets);
                    setFromSheet(m.values);
                    setSheetErrors(m.errors);
                    toast(`${m.values.size} leituras encontradas na planilha`);
                  } catch (err) {
                    toast((err as Error).message, 'error');
                  }
                  e.target.value = '';
                }}
              />
            </label>
            <button type="button" className="btn" onClick={downloadTemplate}>
              <Download size={14} /> Modelo
            </button>
          </div>
        </Field>
      </div>
      {sheetErrors.length > 0 && (
        <div className="mb-3 text-sm text-critical">
          {sheetErrors.length} linha(s) da planilha ignorada(s): {sheetErrors.slice(0, 3).join('; ')}
        </div>
      )}
      <div className="max-h-[50vh] overflow-y-auto rounded-lg border border-line">
        <table className="w-full text-sm">
          <thead className="sticky top-0 bg-surface-2 text-left text-xs uppercase text-ink-3">
            <tr>
              <th className="px-3 py-2">Unidade</th>
              <th className="px-3 py-2">Medidor</th>
              <th className="px-3 py-2 text-right">Leitura inicial hoje</th>
              <th className="px-3 py-2 text-right">Nova leitura</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const sheet = fromSheet.get(r.meterId);
              const t = typed[r.meterId] ?? '';
              const bad = t.trim() !== '' && Number.isNaN(parseReadingValue(t));
              return (
                <tr key={r.meterId} className="border-t border-line">
                  <td className="px-3 py-1.5 font-medium">
                    {r.bloco ? `${r.bloco} · ` : ''}
                    {r.unidade}
                  </td>
                  <td className="px-3 py-1.5 text-ink-2">{r.medidor}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums text-ink-2">
                    {r.leitura_inicial === null ? '—' : num(r.leitura_inicial, 3)}
                    {r.data_leitura_inicial && <div className="text-xs text-ink-3">{dateTime(r.data_leitura_inicial)}</div>}
                  </td>
                  <td className="px-3 py-1.5 text-right">
                    <input
                      className={`input ml-auto w-32 text-right ${bad ? 'border-critical' : ''}`}
                      inputMode="decimal"
                      placeholder={sheet ? num(sheet.value, 3) : ''}
                      value={t}
                      onChange={(e) => setTyped((x) => ({ ...x, [r.meterId]: e.target.value }))}
                    />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Modal>
  );
}
