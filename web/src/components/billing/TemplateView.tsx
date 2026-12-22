import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { useEffect, useState } from 'react';
import { api, fetchDocument } from '../../lib/api';
import type { BillingTemplate } from '../../lib/billing';
import type { Condominium } from '../../lib/types';
import { Card, ErrorBox, Field, Segmented, Spinner, Tag, useToast } from '../ui';
import { ExportFormat } from './ExportFormat';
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
      <ExportFormat condo={condo} t={t} set={set} />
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
        <button className="btn btn-primary" disabled={save.isPending || t.exportColumns.some((c) => !c.width)} onClick={() => save.mutate()}>
          Salvar modelo
        </button>
      </div>
    </>
  );
}
