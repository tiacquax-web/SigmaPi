import { useMutation, useQuery } from '@tanstack/react-query';
import { FormEvent, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ErrorBox, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { BrandScope } from '../lib/branding';
import type { InviteInfo } from '../lib/resident';
import type { SessionUser } from '../lib/types';
import { Frame } from './ResetPassword';

/** Convite do morador: cria o acesso (ou entra com a conta que já tem) e abre a área dele. */
export function InvitePage() {
  // O código vem depois do #: não vai para o servidor nem para registros de acesso.
  const [token] = useState(() => window.location.hash.replace(/^#/, ''));
  const { enter } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const check = useQuery({
    queryKey: ['invite', token],
    queryFn: async () => {
      const info = await api.post<InviteInfo>('/public/convite/check', { token });
      setName(info.name ?? '');
      setEmail(info.email ?? '');
      return info;
    },
    enabled: !!token,
    staleTime: Infinity,
    refetchOnWindowFocus: false,
    retry: false,
  });
  const accept = useMutation({
    mutationFn: async () => {
      const { hasAccount } = check.data!;
      await enter(await api.post<{ token: string; user: SessionUser }>('/public/convite/accept', { token, password, email, ...(hasAccount ? {} : { name }) }));
    },
    onSuccess: () => navigate('/morador', { replace: true }),
  });

  if (check.isLoading) return <Spinner />;
  const info = check.data;
  if (!info) {
    return (
      <Frame title="Este convite não vale mais" subtitle="Ele já foi usado, foi trocado por outro ou passou do prazo. Peça um novo à administração do condomínio.">
        {check.error && <ErrorBox error={check.error} />}
        <Link to={`/${window.location.search}`} className="btn mt-4 h-11 w-full justify-center">
          Já tenho acesso
        </Link>
      </Frame>
    );
  }
  const submit = (e: FormEvent) => {
    e.preventDefault();
    accept.mutate();
  };
  return (
    <BrandScope brand={info.brand}>
      <Frame
        title={info.hasAccount ? 'Entre com a sua conta' : 'Crie o seu acesso'}
        subtitle={
          <>
            {info.condominiumName} · Unidade {info.unitLabel}
            <span className="mt-2 block">{info.hasAccount ? 'Você já tem uma conta com este e-mail. Use a mesma senha para acompanhar também esta unidade.' : 'Acompanhe pelo celular o consumo, as contas e as leituras da sua unidade.'}</span>
          </>
        }
      >
        <form onSubmit={submit}>
          {!info.hasAccount && (
            <label className="mb-4 block">
              <span className="label">Seu nome</span>
              <input className="input h-11 text-base" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} maxLength={150} autoComplete="name" />
            </label>
          )}
          <label className="mb-4 block">
            <span className="label">E-mail</span>
            <input className="input h-11 text-base disabled:opacity-70" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required disabled={!!info.email} autoComplete="username" />
          </label>
          <label className="mb-5 block">
            <span className="label">{info.hasAccount ? 'Sua senha' : 'Crie uma senha'}</span>
            <input className="input h-11 text-base" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={info.hasAccount ? 1 : 8} autoComplete={info.hasAccount ? 'current-password' : 'new-password'} />
            {!info.hasAccount && <span className="mt-1 block text-xs text-ink-3">Mínimo de 8 caracteres.</span>}
          </label>
          {accept.error && (
            <div className="mb-4">
              <ErrorBox error={accept.error} />
            </div>
          )}
          <button className="btn btn-primary h-11 w-full justify-center" disabled={accept.isPending}>
            {accept.isPending ? 'Entrando…' : info.hasAccount ? 'Entrar' : 'Criar acesso'}
          </button>
          {info.hasAccount && (
            <Link to={`/esqueci-senha${window.location.search}`} className="mt-4 block text-center text-sm text-accent hover:underline">
              Esqueci a senha
            </Link>
          )}
        </form>
      </Frame>
    </BrandScope>
  );
}
