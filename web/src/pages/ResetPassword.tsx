import { useMutation, useQuery } from '@tanstack/react-query';
import { CircleCheck, KeyRound, MailCheck } from 'lucide-react';
import { FormEvent, ReactNode, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { Logo, PoweredBy } from '../components/Layout';
import { ErrorBox, Spinner } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { useBrand } from '../lib/branding';

/** Moldura das telas de senha e do convite, com a marca da empresa. */
export function Frame({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children: ReactNode }) {
  const brand = useBrand();
  return (
    <div className="flex min-h-full items-center justify-center p-6">
      <div className="card w-full max-w-md p-7">
        <Logo />
        <h1 className="mt-7 text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-ink-2">{subtitle}</p>}
        <div className="mt-6">{children}</div>
        {brand.supportEmail && (
          <p className="mt-5 text-center text-xs text-ink-3">
            Precisa de ajuda? <a className="text-accent hover:underline" href={`mailto:${brand.supportEmail}`}>{brand.supportEmail}</a>
          </p>
        )}
        <PoweredBy className="mt-4 text-center" />
      </div>
    </div>
  );
}

/** Mantém ?empresa= para a marca continuar certa ao voltar. */
const useKeepBrand = (path: string) => `${path}${useLocation().search}`;

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const back = useKeepBrand('/');
  const send = useMutation({ mutationFn: () => api.post<{ emailConfigured: boolean }>('/auth/forgot', { email }) });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    send.mutate();
  };
  if (send.data) {
    return (
      <Frame title={send.data.emailConfigured ? 'Confira seu e-mail' : 'Fale com o administrador'}>
        <div className="flex gap-3 text-sm text-ink-2">
          <MailCheck size={20} className="mt-0.5 shrink-0 text-accent" />
          {send.data.emailConfigured ? (
            <p>
              Se <strong className="text-ink">{email}</strong> tiver acesso ao painel, o link para criar uma nova senha chega em alguns minutos. Ele vale por 1 hora. Confira também a caixa de spam.
            </p>
          ) : (
            <p>O envio de e-mails ainda não está ligado neste painel. Peça ao administrador da sua empresa para gerar um link de nova senha na tela Usuários.</p>
          )}
        </div>
        <Link to={back} className="btn mt-6 h-10 w-full justify-center">
          Voltar para a entrada
        </Link>
      </Frame>
    );
  }
  return (
    <Frame title="Esqueceu a senha?" subtitle="Informe o e-mail que você usa para entrar. Vamos enviar um link para criar uma nova senha.">
      <form onSubmit={submit}>
        <label className="mb-5 block">
          <span className="label">E-mail</span>
          <input className="input h-10" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus autoComplete="username" />
        </label>
        {send.error && (
          <div className="mb-4">
            <ErrorBox error={send.error} />
          </div>
        )}
        <button className="btn btn-primary h-10 w-full justify-center" disabled={send.isPending}>
          {send.isPending ? 'Enviando…' : 'Enviar link'}
        </button>
        <Link to={back} className="mt-4 block text-center text-sm text-accent hover:underline">
          Voltar para a entrada
        </Link>
      </form>
    </Frame>
  );
}

export function ResetPasswordPage() {
  // O código vem depois do #: não vai para o servidor nem para registros de acesso.
  const [token] = useState(() => window.location.hash.replace(/^#/, ''));
  const [password, setPassword] = useState('');
  const [again, setAgain] = useState('');
  const { logout } = useAuth();
  const navigate = useNavigate();
  const back = useKeepBrand('/');
  const forgot = useKeepBrand('/esqueci-senha');
  const check = useQuery({
    queryKey: ['reset-check', token],
    queryFn: () => (token ? api.post<{ valid: boolean }>('/auth/reset/check', { token }) : { valid: false }),
    staleTime: Infinity,
    retry: false,
  });
  const save = useMutation({ mutationFn: () => api.post('/auth/reset', { token, password }), onSuccess: logout });
  const mismatch = again.length > 0 && again !== password;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (password === again) save.mutate();
  };

  if (check.isLoading) return <Spinner />;
  if (save.isSuccess) {
    return (
      <Frame title="Senha criada">
        <div className="flex gap-3 text-sm text-ink-2">
          <CircleCheck size={20} className="shrink-0 text-good" />
          <p>Pronto, sua nova senha já vale. Os outros aparelhos em que você estava conectado precisam entrar de novo.</p>
        </div>
        <button className="btn btn-primary mt-6 h-10 w-full justify-center" onClick={() => navigate(back)}>
          Entrar
        </button>
      </Frame>
    );
  }
  if (check.error) {
    return (
      <Frame title="Criar nova senha">
        <ErrorBox error={check.error} />
      </Frame>
    );
  }
  if (!check.data?.valid) {
    return (
      <Frame title="Este link não vale mais" subtitle="Ele já foi usado ou passou do prazo. Peça um novo para continuar.">
        <Link to={forgot} className="btn btn-primary h-10 w-full justify-center">
          Pedir novo link
        </Link>
      </Frame>
    );
  }
  return (
    <Frame title="Criar nova senha" subtitle="Use pelo menos 8 caracteres.">
      <form onSubmit={submit}>
        <label className="mb-4 block">
          <span className="label">Nova senha</span>
          <input className="input h-10" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoFocus autoComplete="new-password" />
        </label>
        <label className="mb-5 block">
          <span className="label">Repita a nova senha</span>
          <input className="input h-10" type="password" value={again} onChange={(e) => setAgain(e.target.value)} required minLength={8} autoComplete="new-password" />
          {mismatch && <span className="mt-1 block text-xs text-critical">As senhas não são iguais.</span>}
        </label>
        {save.error && (
          <div className="mb-4">
            <ErrorBox error={save.error} />
          </div>
        )}
        <button className="btn btn-primary h-10 w-full justify-center" disabled={save.isPending || password.length < 8 || password !== again}>
          <KeyRound size={15} /> {save.isPending ? 'Salvando…' : 'Salvar nova senha'}
        </button>
      </form>
    </Frame>
  );
}
