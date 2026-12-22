import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDown, ArrowUp, Eye, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, fetchDocument } from '../../lib/api';
import { BillingTemplate, EXPORT_COLUMNS, ExportColumn } from '../../lib/billing';
import type { Condominium } from '../../lib/types';
import { Card, ErrorBox, Field, Segmented, Spinner, Tag, useToast } from '../ui';
import { Check } from './RulesView';

interface TemplateData {
  resolved: BillingTemplate;
  inherited: BillingTemplate;
  customized: boolean;
}
const FIELDS = '{unidade}, {responsavel}, {condominio}, {empresa}, {servico}, {referencia}, {periodo}, {vencimento}, {consumo}, {valor}';

/** Textos e formato da filipeta, do e-mail e do arquivo da administradora: padrão da empresa ou só deste condomínio. */
export function TemplateView({ condo }: { condo: Condominium }) {
  const [scope, setScope] = useState<'condo' | 'company'>('condo');
  const base = scope === 'condo' ? `/admin/condominiums/${condo.id}/billing/template` : '/admin/billing/template';
  const { data, error } = useQuery({ queryKey: ['billing-template', scope === 'condo' ? condo.id : 'company'], queryFn: () => api.get<TemplateData>(base) });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented
          value={scope}
          onChange={setScope}
          options={[
            { value: 'condo', label: `Só ${condo.name}` },
            { value: 'company', label: 'Padrão da empresa' },
          ]}
        />
        <span className="text-xs text-ink-3">{scope === 'condo' ? 'O que não for alterado aqui segue o padrão da empresa.' : 'Vale para todos os condomínios sem ajuste próprio.'} O logo, as cores e os dados de contato vêm da marca.</span>
      </div>
      {error ? <ErrorBox error={error} /> : data ? <TemplateForm key={scope} base={base} condo={condo} scope={scope} data={data} /> : <Spinner />}
    </div>
  );
}

function TemplateForm({ base, condo, scope, data }: { base: string; condo: Condominium; scope: 'condo' | 'company'; data: TemplateData }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [t, setT] = useState(data.resolved);
  useEffect(() => setT(data.resolved), [data.resolved]);
  const set = (patch: Partial<BillingTemplate>) => setT((x) => ({ ...x, ...patch }));
  const done = (text: string) => ({
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['billing-template'] });
      toast(text);
    },
    onError: (e: Error) => toast(e.message, 'error'),
  });
  const save = useMutation({ mutationFn: () => api.put(base, t), ...done('Modelo salvo') });
  const reset = useMutation({ mutationFn: () => api.del(base), ...done('Voltou ao padrão da empresa') });
  const preview = useMutation({ mutationFn: () => fetchDocument(`/admin/condominiums/${condo.id}/billing/template/preview`, { body: t, open: true }), onError: (e) => toast((e as Error).message, 'error') });
  const cols = t.exportColumns;
  const setCols = (exportColumns: BillingTemplate['exportColumns']) => set({ exportColumns });
  const move = (i: number, by: number) => {
    const next = [...cols];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setCols(next);
  };
  const unused = (Object.keys(EXPORT_COLUMNS) as ExportColumn[]).filter((k) => !cols.some((c) => c.key === k));
  const fixed = t.exportFormat === 'fixo';

  return (
    <>
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="Filipeta">
          <Field label="Título">
            <input className="input" maxLength={80} value={t.slipTitle} onChange={(e) => set({ slipTitle: e.target.value })} />
          </Field>
          <Field label="Filipetas por folha A4">
            <select className="input" value={t.slipsPerPage} onChange={(e) => set({ slipsPerPage: Number(e.target.value) as 1 | 2 | 3 })}>
              <option value={1}>1, folha inteira</option>
              <option value={2}>2, com linha de corte</option>
              <option value={3}>3, com linha de corte</option>
            </select>
          </Field>
          <Field label="Recado para todas as unidades" hint={`Pode usar ${FIELDS}.`}>
            <textarea className="input h-20 py-2" maxLength={400} value={t.message} onChange={(e) => set({ message: e.target.value })} />
          </Field>
          <Check on={t.showBreakdown} onChange={(v) => set({ showBreakdown: v })} title="Mostrar a composição do valor" />
          <Check on={t.showHistory} onChange={(v) => set({ showHistory: v })} title="Mostrar o histórico de consumo" />
          <Check on={t.showBill} onChange={(v) => set({ showBill: v })} title="Mostrar o valor da conta da concessionária" />
          <Check on={t.showResponsible} onChange={(v) => set({ showResponsible: v })} title="Mostrar o nome do responsável" />
        </Card>
        <Card title="E-mail com a filipeta">
          <Field label="Assunto">
            <input className="input" maxLength={150} value={t.emailSubject} onChange={(e) => set({ emailSubject: e.target.value })} />
          </Field>
          <Field label="Mensagem" hint={`Pode usar ${FIELDS}.`}>
            <textarea className="input h-44 py-2" maxLength={2000} value={t.emailMessage} onChange={(e) => set({ emailMessage: e.target.value })} />
          </Field>
        </Card>
      </div>
      <Card title="Arquivo da administradora">
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Formato">
            <select className="input" value={t.exportFormat} onChange={(e) => set({ exportFormat: e.target.value as BillingTemplate['exportFormat'] })}>
              <option value="csv">CSV</option>
              <option value="txt">TXT com separador</option>
              <option value="fixo">TXT de posição fixa</option>
            </select>
          </Field>
          {!fixed && (
            <Field label="Separador">
              <select className="input" value={t.exportSeparator} onChange={(e) => set({ exportSeparator: e.target.value as BillingTemplate['exportSeparator'] })}>
                <option value=";">Ponto e vírgula</option>
                <option value=",">Vírgula</option>
                <option value="|">Barra vertical</option>
                <option value="tab">Tabulação</option>
              </select>
            </Field>
          )}
          <Field label="Valores em reais">
            <select className="input" value={t.exportDecimal} onChange={(e) => set({ exportDecimal: e.target.value as BillingTemplate['exportDecimal'] })}>
              <option value=",">Com vírgula: 146,15</option>
              <option value=".">Com ponto: 146.15</option>
              <option value="centavos">Em centavos: 14615</option>
            </select>
          </Field>
          <Field label="Texto da descrição">
            <input className="input" maxLength={150} value={t.exportDescription} onChange={(e) => set({ exportDescription: e.target.value })} />
          </Field>
        </div>
        {!fixed && <Check on={t.exportHeader} onChange={(v) => set({ exportHeader: v })} title="Nome das colunas na primeira linha" />}
        <span className="label">Colunas, na ordem do arquivo</span>
        <ul className="divide-y divide-line rounded-lg border border-line">
          {cols.map((c, i) => (
            <li key={c.key} className="flex items-center gap-2 px-3 py-1.5 text-sm">
              <span className="w-5 text-xs text-ink-3">{i + 1}</span>
              <span className="min-w-0 flex-1">{EXPORT_COLUMNS[c.key]}</span>
              {fixed && (
                <label className="flex items-center gap-1.5 text-xs text-ink-3">
                  posições
                  <input className="input h-8 w-20" type="number" min={1} max={200} value={c.width || ''} onChange={(e) => setCols(cols.map((x, j) => (j === i ? { ...x, width: Number(e.target.value) } : x)))} />
                </label>
              )}
              <button className="btn btn-ghost p-1.5" aria-label={`Subir ${EXPORT_COLUMNS[c.key]}`} disabled={i === 0} onClick={() => move(i, -1)}>
                <ArrowUp size={14} />
              </button>
              <button className="btn btn-ghost p-1.5" aria-label={`Descer ${EXPORT_COLUMNS[c.key]}`} disabled={i === cols.length - 1} onClick={() => move(i, 1)}>
                <ArrowDown size={14} />
              </button>
              <button className="btn btn-ghost p-1.5" aria-label={`Tirar ${EXPORT_COLUMNS[c.key]}`} disabled={cols.length === 1} onClick={() => setCols(cols.filter((_, j) => j !== i))}>
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
        {unused.length > 0 && (
          <select className="input mt-3 w-auto" aria-label="Adicionar coluna" value="" onChange={(e) => setCols([...cols, { key: e.target.value as ExportColumn, width: 12 }])}>
            <option value="">Adicionar coluna…</option>
            {unused.map((k) => (
              <option key={k} value={k}>
                {EXPORT_COLUMNS[k]}
              </option>
            ))}
          </select>
        )}
      </Card>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {scope === 'condo' && data.customized && (
          <>
            <Tag tone="accent">Ajuste próprio</Tag>
            <button className="btn" disabled={reset.isPending} onClick={() => reset.mutate()}>
              Voltar ao padrão da empresa
            </button>
          </>
        )}
        <button className="btn" disabled={preview.isPending} onClick={() => preview.mutate()}>
          <Eye size={15} /> Ver exemplo da filipeta
        </button>
        <button className="btn btn-primary" disabled={save.isPending || cols.some((c) => !c.width)} onClick={() => save.mutate()}>
          Salvar modelo
        </button>
      </div>
    </>
  );
}
