import { useQuery } from '@tanstack/react-query';
import clsx from 'clsx';
import { Plus, ReceiptText } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { api } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { BillingCycleRow, BillingSetup, brl, dayLabel, modalityLabel, refLabel } from '../../lib/billing';
import { date, num, utilityLabel } from '../../lib/format';
import type { Condominium } from '../../lib/types';
import { Card, Empty, ErrorBox, Segmented, Spinner, Tag } from '../ui';
import { CycleForm } from './CycleForm';
import { CycleView } from './CycleView';
import { RulesView } from './RulesView';
import { TemplateView } from './TemplateView';
import { UnitsView } from './UnitsView';

type View = 'fechamentos' | 'regras' | 'unidades' | 'modelo';

/** Aba "Cobrança" do condomínio. Síndico e perfil de leitura veem só os fechamentos. */
export function BillingTab({ condo }: { condo: Condominium }) {
  const { can, user } = useAuth();
  const admin = can('admin') && !user?.condominiumId;
  const [view, setView] = useState<View>('fechamentos');
  const [params, setParams] = useSearchParams();
  const cycleId = params.get('fechamento');
  const [creating, setCreating] = useState(false);
  const openCycle = (id: string | null) =>
    setParams((p) => {
      const n = new URLSearchParams(p);
      n.set('aba', 'cobranca');
      if (id) n.set('fechamento', id);
      else n.delete('fechamento');
      return n;
    });
  const cycles = useQuery({ queryKey: ['billing-cycles', condo.id], queryFn: () => api.get<BillingCycleRow[]>(`/admin/condominiums/${condo.id}/billing/cycles`) });
  const setup = useQuery({ queryKey: ['billing-setup', condo.id], queryFn: () => api.get<BillingSetup>(`/admin/condominiums/${condo.id}/billing/setup`), enabled: admin });

  if (cycleId) return <CycleView id={cycleId} condo={condo} admin={admin} onBack={() => openCycle(null)} />;
  const configured = setup.data?.utilities.filter((u) => u.configured) ?? [];

  return (
    <div className="space-y-4">
      {admin && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { value: 'fechamentos', label: 'Fechamentos' },
              { value: 'regras', label: 'Regras e tarifas' },
              { value: 'unidades', label: 'Unidades' },
              { value: 'modelo', label: 'Filipeta e arquivos' },
            ]}
          />
          {view === 'fechamentos' && configured.length > 0 && (
            <button className="btn btn-primary" onClick={() => setCreating(true)}>
              <Plus size={15} /> Novo fechamento
            </button>
          )}
        </div>
      )}
      {admin && setup.error && <ErrorBox error={setup.error} />}
      {view === 'regras' && (setup.data ? <RulesView condo={condo} setup={setup.data} /> : <Spinner />)}
      {view === 'unidades' && (setup.data ? <UnitsView condo={condo} setup={setup.data} /> : <Spinner />)}
      {view === 'modelo' && <TemplateView condo={condo} />}
      {view === 'fechamentos' && (
        <>
          {admin && configured.length > 0 && (
            <p className="text-xs text-ink-3">
              {configured.map((u) => `${utilityLabel[u.utility]}: ${modalityLabel[u.settings.modality].toLowerCase()}`).join(' · ')}
            </p>
          )}
          <Card title="Fechamentos da cobrança" bodyClass="overflow-x-auto p-0">
            {cycles.isLoading ? (
              <Spinner />
            ) : cycles.error ? (
              <div className="p-5">
                <ErrorBox error={cycles.error} />
              </div>
            ) : !cycles.data?.length ? (
              <Empty icon={<ReceiptText size={28} />} title="Nenhum fechamento ainda">
                {!admin ? (
                  'Quando a administração fechar o primeiro ciclo, ele aparece aqui.'
                ) : configured.length ? (
                  'Crie o primeiro com o valor e o consumo que vieram na conta da concessionária.'
                ) : (
                  <>
                    Comece escolhendo a modalidade de cobrança.
                    <button className="btn btn-primary mx-auto mt-4" onClick={() => setView('regras')}>
                      Definir as regras
                    </button>
                  </>
                )}
              </Empty>
            ) : (
              <table className="table">
                <thead>
                  <tr>
                    <th>Referência</th>
                    <th>Leituras</th>
                    <th className="text-right">Unidades</th>
                    <th className="text-right">Conta</th>
                    <th className="text-right">Cobrado das unidades</th>
                    <th>Vencimento</th>
                    <th>Situação</th>
                    <th>E-mails</th>
                  </tr>
                </thead>
                <tbody>
                  {cycles.data.map((c) => (
                    <tr key={c.id} className="cursor-pointer" onClick={() => openCycle(c.id)}>
                      <td>
                        <button className="font-medium hover:underline" onClick={() => openCycle(c.id)}>
                          {refLabel(c.reference)}
                        </button>
                        <div className="text-xs text-ink-3">{utilityLabel[c.utility]}</div>
                      </td>
                      <td className="whitespace-nowrap text-ink-2">
                        {date(c.from)} a {date(new Date(Date.parse(c.to) - 1))}
                      </td>
                      <td className="tabular text-right">{num(c.units, 0)}</td>
                      <td className="tabular whitespace-nowrap text-right">{brl(c.bill.total)}</td>
                      <td className="tabular whitespace-nowrap text-right font-medium">{brl(c.totals.charged)}</td>
                      <td>{dayLabel(c.dueDate)}</td>
                      <td>
                        <Tag tone={c.status === 'fechado' ? 'good' : 'warning'}>{c.status === 'fechado' ? 'Fechado' : 'Aberto'}</Tag>
                        {c.status === 'aberto' && c.pending > 0 && <div className="mt-0.5 text-xs text-warning">{c.pending} a conferir</div>}
                      </td>
                      <td className={clsx('whitespace-nowrap text-xs', c.emailsFailed ? 'text-critical' : 'text-ink-2')}>
                        {c.emailsSent || c.emailsFailed ? `${c.emailsSent} enviados${c.emailsFailed ? `, ${c.emailsFailed} falharam` : ''}` : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Card>
        </>
      )}
      {creating && setup.data && (
        <CycleForm
          condo={condo}
          setup={setup.data}
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            setCreating(false);
            openCycle(id);
          }}
        />
      )}
    </div>
  );
}
