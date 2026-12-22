import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api';
import { cleanMap, ConnectorMap, EMPTY_MAP, headerRowIndex, PreviewResponse, sheetToObjects } from '../../lib/connector';
import { readSheet } from '../../lib/sheet';
import type { Connection } from '../../lib/types';
import { Field, Modal, useToast } from '../ui';
import { MappingEditor } from './MappingEditor';

const CHUNK = 1000;

/** Importa uma planilha qualquer (Excel ou CSV), com as colunas mapeadas na tela. */
export function ImportRows({ conn, onClose }: { conn: Connection; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const generic = (conn.settings as { generic?: { map?: ConnectorMap; timezone?: string; http?: unknown; webhook?: unknown } }).generic;
  // O mapeamento de quem recebe por API ou webhook é do JSON deles, não serve para planilha.
  const own = !generic?.http && !generic?.webhook && !conn.settings.mqtt && !conn.settings.batch;
  const [sheet, setSheet] = useState<string[][] | null>(null);
  const [header, setHeader] = useState(0);
  const [map, setMap] = useState<ConnectorMap>((own && generic?.map) || EMPTY_MAP);
  const [progress, setProgress] = useState('');
  const rows = sheet ? sheetToObjects(sheet, header) : [];

  const suggest = async (data: Record<string, string>[]) => {
    const known = own && generic?.map && data[0] && generic.map.deviceId in data[0];
    if (known) return setMap(generic.map!);
    const r = await api.post<PreviewResponse>('/admin/connectors/preview', { sample: data.slice(0, 50) });
    setMap({ ...r.map, values: r.map.values.length ? r.map.values : EMPTY_MAP.values });
  };
  const open = async (file: File | undefined) => {
    if (!file) return;
    try {
      const all = await readSheet(file);
      const h = headerRowIndex(all);
      const data = sheetToObjects(all, h);
      if (!data.length) throw new Error('A planilha está vazia');
      await suggest(data);
      setHeader(h);
      setSheet(all);
    } catch (e) {
      toast((e as Error).message, 'error');
    }
  };

  const send = useMutation({
    mutationFn: async () => {
      const m = cleanMap(map);
      if (!m?.deviceId || !m.values.length) throw new Error('Diga qual coluna identifica o medidor e qual traz a leitura');
      const total = { inserted: 0, readings: 0 };
      // Sem coluna de data, todas as partes do envio usam a mesma hora.
      const fixed = m.time ? m : { ...m, time: `=${new Date().toISOString()}` };
      for (let i = 0; i < rows.length; i += CHUNK) {
        setProgress(`${Math.min(i + CHUNK, rows.length)} de ${rows.length}`);
        const r = await api.post<{ inserted: number; readings: number }>(`/admin/connectors/${conn.id}/rows`, { rows: rows.slice(i, i + CHUNK), map: fixed });
        total.inserted += r.inserted;
        total.readings += r.readings;
      }
      if (own && !m.time?.startsWith('=')) await api.patch(`/admin/connections/${conn.id}`, { settings: { ...conn.settings, generic: { ...generic, map: m } } });
      return total;
    },
    onSuccess: (t) => {
      const same = t.readings - t.inserted;
      toast(`${t.inserted} leituras importadas${same ? `, ${same} já existiam` : ''}`, t.inserted ? 'good' : 'info');
      void qc.invalidateQueries();
      onClose();
    },
    onError: (e) => {
      setProgress('');
      toast((e as Error).message, 'error');
    },
  });

  return (
    <Modal
      title={`Importar planilha · ${conn.name}`}
      open
      onClose={onClose}
      wide="xl"
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button className="btn btn-primary" disabled={!rows.length || send.isPending} onClick={() => send.mutate()}>
            {send.isPending ? `Importando ${progress}` : `Importar ${rows.length || ''} linhas`}
          </button>
        </>
      }
    >
      <Field label="Planilha (.xlsx ou .csv)" hint="Vale qualquer modelo. Repetir a importação não duplica leituras.">
        <input type="file" accept=".csv,.xlsx,.txt" className="input" onChange={(e) => void open(e.target.files?.[0])} />
      </Field>
      {sheet && (
        <>
          <Field label="Linha com o nome das colunas">
            <select
              className="input"
              value={header}
              onChange={(e) => {
                const h = Number(e.target.value);
                setHeader(h);
                void suggest(sheetToObjects(sheet, h)).catch((err) => toast((err as Error).message, 'error'));
              }}
            >
              {sheet.slice(0, 40).map((r, i) => (
                <option key={i} value={i}>
                  {i + 1}: {r.filter(Boolean).join(' | ').slice(0, 100)}
                </option>
              ))}
            </select>
          </Field>
          <MappingEditor map={map} onChange={setMap} sample={rows.slice(0, 200)} timezone={generic?.timezone} isSheet />
        </>
      )}
    </Modal>
  );
}
