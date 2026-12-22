import { Activity, Bell, Lock, Waves } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { Logo, PoweredBy } from '../components/Layout';
import { useBrand } from '../lib/branding';
import { ErrorBox } from '../components/ui';
import { useAuth } from '../lib/auth';

export function LoginPage() {
  const { login, setup, needsSetup } = useAuth();
  const brand = useBrand();
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (needsSetup) await setup(name, email, password);
      else await login(email, password);
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-full lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden overflow-hidden border-r border-line bg-surface lg:flex lg:flex-col lg:justify-between lg:p-12">
        <Logo />
        <div className="relative z-10 max-w-lg">
          <h1 className="text-4xl font-semibold leading-tight tracking-tight">Todos os seus medidores e reservatórios, em um só lugar, ao vivo.</h1>
          <p className="mt-4 text-ink-2">Medidores de diversos fabricantes conectados numa central única, com alertas, previsão de autonomia e relatórios prontos.</p>
          <ul className="mt-8 space-y-3 text-sm text-ink-2">
            <li className="flex items-center gap-3"><Activity size={18} className="text-accent" /> Leituras chegando em tempo real, 24 horas por dia</li>
            <li className="flex items-center gap-3"><Bell size={18} className="text-accent" /> Alertas de nível, vazão, falta de comunicação e vazamento</li>
            <li className="flex items-center gap-3"><Waves size={18} className="text-accent" /> Quanto tempo cada reservatório ainda aguenta</li>
          </ul>
        </div>
        <div className="text-xs text-ink-3">
          © {new Date().getFullYear()} {brand.name}
          <PoweredBy className="mt-1" />
        </div>
        <div className="pointer-events-none absolute -right-40 -top-40 h-[520px] w-[520px] rounded-full bg-accent/20 blur-[120px]" />
      </div>

      <div className="flex items-center justify-center p-6">
        <form onSubmit={submit} className="w-full max-w-sm">
          <div className="mb-8 lg:hidden">
            <Logo />
          </div>
          <h2 className="text-2xl font-semibold tracking-tight">{needsSetup ? 'Primeiro acesso' : 'Entrar'}</h2>
          <p className="mb-6 mt-1 text-sm text-ink-2">
            {needsSetup ? `Crie o usuário administrador do ${brand.productName}.` : 'Use seu e-mail e senha de acesso ao painel.'}
          </p>
          {needsSetup && (
            <label className="mb-4 block">
              <span className="label">Seu nome</span>
              <input className="input h-10" value={name} onChange={(e) => setName(e.target.value)} required minLength={2} autoFocus />
            </label>
          )}
          <label className="mb-4 block">
            <span className="label">E-mail</span>
            <input className="input h-10" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus={!needsSetup} autoComplete="username" />
          </label>
          <label className="mb-5 block">
            <span className="flex items-baseline justify-between">
              <span className="label">Senha</span>
              {!needsSetup && (
                <Link to={`/esqueci-senha${window.location.search}`} className="text-xs text-accent hover:underline">
                  Esqueci minha senha
                </Link>
              )}
            </span>
            <input
              className="input h-10"
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={needsSetup ? 8 : 1}
              autoComplete={needsSetup ? 'new-password' : 'current-password'}
            />
            {needsSetup && <span className="mt-1 block text-xs text-ink-3">Mínimo de 8 caracteres.</span>}
          </label>
          {!!error && (
            <div className="mb-4">
              <ErrorBox error={error} />
            </div>
          )}
          <button className="btn btn-primary h-10 w-full justify-center" disabled={busy}>
            <Lock size={15} />
            {busy ? 'Entrando…' : needsSetup ? 'Criar administrador e entrar' : 'Entrar'}
          </button>
          {brand.supportEmail && (
            <p className="mt-4 text-center text-xs text-ink-3">
              Problemas para entrar? <a className="text-accent hover:underline" href={`mailto:${brand.supportEmail}`}>{brand.supportEmail}</a>
            </p>
          )}
          <PoweredBy className="mt-6 text-center lg:hidden" />
        </form>
      </div>
    </div>
  );
}
