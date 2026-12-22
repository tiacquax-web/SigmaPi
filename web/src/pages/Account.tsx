import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { MobileAlertsCard } from '../components/MobileAlerts';
import { Card, Field, PageHeader, useToast } from '../components/ui';
import { api, session } from '../lib/api';
import { useAuth } from '../lib/auth';
import { roleLabel } from '../lib/format';

export function AccountPage() {
  const { user } = useAuth();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const change = useMutation({
    mutationFn: () => api.post<{ token?: string }>('/auth/password', { currentPassword: current, newPassword: next }),
    onSuccess: (r) => {
      // As outras sessões são encerradas; esta segue com um código novo.
      if (r.token) session.set(r.token);
      toast('Senha alterada. Os outros aparelhos precisam entrar de novo.');
      setCurrent('');
      setNext('');
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
  return (
    <>
      <PageHeader title="Minha conta" subtitle={`${user?.name} · ${user?.email ?? ''} · ${!user ? '' : user.accessScope === 'unit' ? 'Morador' : roleLabel[user.role]}`} />
      <div className="grid max-w-5xl grid-cols-1 items-start gap-4 lg:grid-cols-2">
        {user?.role !== 'reader' && <MobileAlertsCard />}
        <Card title="Trocar senha">
          <Field label="Senha atual">
            <input className="input" type="password" value={current} onChange={(e) => setCurrent(e.target.value)} autoComplete="current-password" />
          </Field>
          <Field label="Nova senha" hint="Mínimo de 8 caracteres.">
            <input className="input" type="password" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" />
          </Field>
          <button className="btn btn-primary" disabled={!current || next.length < 8 || change.isPending} onClick={() => change.mutate()}>
            Salvar nova senha
          </button>
        </Card>
      </div>
    </>
  );
}
