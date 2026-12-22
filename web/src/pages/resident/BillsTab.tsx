import { useMutation, useQuery } from '@tanstack/react-query';
import { Download, ReceiptText } from 'lucide-react';
import { Empty, ErrorBox, Spinner, useToast } from '../../components/ui';
import { api, fetchDocument } from '../../lib/api';
import { brl, dayLabel, refLabel } from '../../lib/billing';
import { num, utilityLabel } from '../../lib/format';
import { amount, rangeText, type ResidentBill, type Stay } from '../../lib/resident';
import { UtilityIcon } from './parts';

/** Contas fechadas da unidade, com a composição do valor e a filipeta em PDF. */
export function BillsTab({ stay }: { stay: Stay }) {
  const { data, error } = useQuery({ queryKey: ['morador', stay.id, 'contas'], queryFn: () => api.get<ResidentBill[]>(`/morador/${stay.id}/contas`) });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Spinner />;
  if (!data.length)
    return (
      <div className="card">
        <Empty icon={<ReceiptText size={28} />} title="Nenhuma conta ainda">
          As contas aparecem aqui quando a administração fecha o ciclo. Enquanto isso, veja a previsão na tela Início.
        </Empty>
      </div>
    );
  return (
    <div className="space-y-3">
      {data.map((b, i) => (
        <Bill key={b.id} stay={stay} bill={b} open={i === 0} />
      ))}
    </div>
  );
}

function Bill({ stay, bill: b, open }: { stay: Stay; bill: ResidentBill; open: boolean }) {
  const toast = useToast();
  const slip = useMutation({ mutationFn: () => fetchDocument(`/morador/${stay.id}/contas/${b.id}/filipeta.pdf`), onError: (e) => toast((e as Error).message, 'error') });
  return (
    <details className="card" open={open}>
      <summary className="flex cursor-pointer list-none items-center gap-3 p-4">
        <UtilityIcon utility={b.utility} size={20} />
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">
            {utilityLabel[b.utility]} · {refLabel(b.reference)}
          </span>
          <span className="block text-sm text-ink-2">{b.dueDate ? `Vence em ${dayLabel(b.dueDate)}` : amount(b.consumption, b.unit)}</span>
        </span>
        <span className="tabular text-lg font-semibold">{brl(b.total)}</span>
      </summary>
      <div className="border-t border-line p-4 text-sm">
        <div className="mb-3 flex justify-between gap-3 text-ink-2">
          <span>{rangeText(b)}</span>
          <span className="tabular">{amount(b.consumption, b.unit)}</span>
        </div>
        <ul className="space-y-2">
          {b.breakdown.map((x, i) => (
            <li key={i} className="flex justify-between gap-3">
              <span>
                {x.label}
                {x.quantity !== null && x.unitPrice !== null && (
                  <span className="block text-xs text-ink-3">
                    {num(x.quantity, 3)} × {brl(x.unitPrice)}
                  </span>
                )}
              </span>
              <span className="tabular shrink-0">{brl(x.amount)}</span>
            </li>
          ))}
        </ul>
        {b.estimated && <p className="mt-3 text-xs text-ink-2">Parte deste consumo foi estimada, porque faltou leitura no fechamento.</p>}
        <button className="btn mt-4 h-11 w-full justify-center" disabled={slip.isPending} onClick={() => slip.mutate()}>
          <Download size={16} /> {slip.isPending ? 'Gerando…' : 'Baixar demonstrativo em PDF'}
        </button>
      </div>
    </details>
  );
}
