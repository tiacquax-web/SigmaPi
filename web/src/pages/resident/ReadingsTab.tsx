import { useQuery } from '@tanstack/react-query';
import { Camera, Gauge } from 'lucide-react';
import { FieldPhoto } from '../../components/FieldPhoto';
import { Empty, ErrorBox, Spinner, Tag } from '../../components/ui';
import { api } from '../../lib/api';
import { dateTime, fieldOccurrenceLabel, num, unitText, utilityLabel } from '../../lib/format';
import type { ResidentReading, Stay } from '../../lib/resident';

/** Leituras feitas no visor do medidor, com a foto que comprova. */
export function ReadingsTab({ stay }: { stay: Stay }) {
  const { data, error } = useQuery({ queryKey: ['morador', stay.id, 'leituras'], queryFn: () => api.get<ResidentReading[]>(`/morador/${stay.id}/leituras`) });
  if (error) return <ErrorBox error={error} />;
  if (!data) return <Spinner />;
  if (!data.length)
    return (
      <div className="card">
        <Empty icon={<Camera size={28} />} title="Nenhuma leitura com foto">
          Quando alguém ler o visor do seu medidor, a leitura e a foto aparecem aqui. Medidores que enviam os dados sozinhos não precisam de foto.
        </Empty>
      </div>
    );
  return (
    <ul className="space-y-3">
      {data.map((r) => (
        <li key={r.id} className="card flex overflow-hidden">
          <div className="grid min-h-28 w-28 shrink-0 place-items-center bg-surface-3 text-ink-3">
            {r.hasPhoto ? <FieldPhoto id={r.id} path={`/morador/${stay.id}/leituras/${r.id}/foto`} alt={`Visor do medidor ${r.meterCode} em ${dateTime(r.readAt)}`} /> : <Gauge size={22} />}
          </div>
          <div className="min-w-0 flex-1 p-3.5 text-sm">
            {r.value === null ? (
              <div className="font-semibold">{(r.occurrence && (fieldOccurrenceLabel as Record<string, string>)[r.occurrence]) ?? 'Sem leitura'}</div>
            ) : (
              <div className="tabular text-lg font-semibold">
                {num(r.value, 3)} <span className="text-sm font-normal text-ink-2">{unitText(r.unit)}</span>
              </div>
            )}
            <div className="text-ink-2">{dateTime(r.readAt)}</div>
            <div className="mb-1.5 truncate text-xs text-ink-3">
              {utilityLabel[r.utility]} · medidor {r.meterCode} · {r.source === 'resident' ? 'enviada pelo morador' : 'feita pelo leiturista'}
            </div>
            {r.status === 'review' && <Tag tone="warning">Em conferência</Tag>}
          </div>
        </li>
      ))}
    </ul>
  );
}
