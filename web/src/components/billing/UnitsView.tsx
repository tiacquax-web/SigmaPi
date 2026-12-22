import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../../lib/api';
import type { BillingSetup } from '../../lib/billing';
import { num } from '../../lib/format';
import type { Condominium } from '../../lib/types';
import { Card, Empty, useToast } from '../ui';
import { NumberInput } from './NumberInput';

/** Área comum e fração ideal de cada unidade. */
export function UnitsView({ condo, setup }: { condo: Condominium; setup: BillingSetup }) {
  const qc = useQueryClient();
  const toast = useToast();
  const [rows, setRows] = useState(setup.units);
  const change = (id: string, patch: Partial<(typeof rows)[number]>) => setRows((r) => r.map((u) => (u.unitId === id ? { ...u, ...patch } : u)));
  const save = useMutation({
    mutationFn: () => api.put(`/admin/condominiums/${condo.id}/billing/units`, { units: rows.map(({ unitId, commonArea, idealFraction }) => ({ unitId, commonArea, idealFraction })) }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['billing-setup', condo.id] });
      void qc.invalidateQueries({ queryKey: ['billing-cycles', condo.id] });
      void qc.invalidateQueries({ queryKey: ['billing-cycle'] });
      toast('Unidades salvas');
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  const invalid = rows.some((u) => Number.isNaN(u.idealFraction) || (u.idealFraction ?? 0) < 0);
  const dirty = rows.some((u, i) => u.commonArea !== setup.units[i]?.commonArea || u.idealFraction !== setup.units[i]?.idealFraction);
  const sum = rows.filter((u) => !u.commonArea).reduce((n, u) => n + (u.idealFraction || 0), 0);

  if (!rows.length)
    return (
      <Card>
        <Empty title="Nenhuma unidade cadastrada">Cadastre na aba Unidades.</Empty>
      </Card>
    );
  return (
    <Card
      title="Unidades na cobrança"
      bodyClass="p-0"
      actions={
        <button className="btn btn-primary" disabled={!dirty || invalid || save.isPending} onClick={() => save.mutate()}>
          Salvar
        </button>
      }
    >
      <p className="px-5 py-3 text-sm text-ink-2">Marque como área comum o que tem medidor mas não é cobrado (portaria, piscina, salão). A fração ideal só é usada quando a diferença da conta é dividida por fração.</p>
      <div className="max-h-[60vh] overflow-auto">
        <table className="table">
          <thead>
            <tr>
              <th>Unidade</th>
              <th>Medidor</th>
              <th>Área comum</th>
              <th>Fração ideal</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.unitId}>
                <td className="font-medium">{u.label}</td>
                <td className="text-ink-2">{u.hasMeter ? 'Sim' : 'Não'}</td>
                <td>
                  <input type="checkbox" aria-label={`${u.label} é área comum`} checked={u.commonArea} onChange={(e) => change(u.unitId, { commonArea: e.target.checked })} />
                </td>
                <td>
                  <NumberInput className="w-32" aria-label={`Fração ideal de ${u.label}`} disabled={u.commonArea} value={u.idealFraction} onChange={(v) => change(u.unitId, { idealFraction: v })} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {sum > 0 && <p className="border-t border-line px-5 py-3 text-xs text-ink-3">Soma das frações: {num(sum, 6)}. Não precisa dar 100: vale a proporção entre elas.</p>}
    </Card>
  );
}
