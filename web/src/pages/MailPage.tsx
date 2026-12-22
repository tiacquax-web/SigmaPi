import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import clsx from 'clsx';
import { AtSign, Check, Copy, Globe, KeyRound, Send, Server, TriangleAlert } from 'lucide-react';
import { ReactNode, useState } from 'react';
import { Card, ErrorBox, Field, PageHeader, Spinner, Tag, useToast } from '../components/ui';
import { api } from '../lib/api';
import { useAuth } from '../lib/auth';
import { dateTime } from '../lib/format';
import type { MailMode, MailSettings } from '../lib/types';

/** Aceitas pelo servidor. 465 e 587 costumam ser bloqueadas pela hospedagem. */
const PORTS = [2525, 2587, 2465, 587, 465];

/** Salva e coloca a resposta na tela. */
function useMailMutation<V>(fn: (v: V) => Promise<MailSettings>, done?: string | ((s: MailSettings) => string)) {
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: fn,
    onSuccess: (s) => {
      qc.setQueryData(['mail'], { ...s });
      void qc.invalidateQueries({ queryKey: ['notifications-status'] });
      if (done) toast(typeof done === 'string' ? done : done(s));
    },
    onError: (e) => toast((e as Error).message, 'error'),
  });
}

export function MailPage() {
  const { data, isLoading, error } = useQuery({ queryKey: ['mail'], queryFn: () => api.get<MailSettings>('/admin/mail') });
  if (error) return <ErrorBox error={error} />;
  if (isLoading || !data) return <Spinner />;
  return (
    <>
      <PageHeader
        title="E-mail de envio"
        subtitle={
          data.isPlatform
            ? 'O e-mail do SigmaPi. Sai por ele tudo o que é enviado pelas empresas que não escolheram usar o próprio.'
            : 'De qual endereço saem os alertas, resumos, relatórios e a recuperação de senha. O nome e o logo são sempre os da sua empresa.'
        }
      />
      {data.lastError && (
        <div className="mb-4 flex items-start gap-3 rounded-xl border border-warning/40 bg-warning/10 p-4 text-sm">
          <TriangleAlert size={18} className="mt-0.5 shrink-0 text-warning" />
          <div className="min-w-0 break-words">
            <div className="font-medium">O último envio falhou{data.lastErrorAt ? ` (${dateTime(data.lastErrorAt)})` : ''}</div>
            <div className="mt-0.5 text-ink-2">{data.lastError}</div>
          </div>
        </div>
      )}
      <div className="grid grid-cols-1 items-start gap-4 xl:grid-cols-[1.6fr_1fr]">
        <Options data={data} />
        <TestCard data={data} />
      </div>
    </>
  );
}

function Options({ data }: { data: MailSettings }) {
  const [open, setOpen] = useState<MailMode>(data.isPlatform && data.mode === 'platform' && !data.platform.ready ? 'domain' : data.mode);
  const use = useMailMutation((mode: MailMode) => api.put<MailSettings>('/admin/mail', { mode }), 'Forma de envio alterada');
  const useButton = (mode: MailMode, disabled = false) =>
    data.mode === mode ? (
      <p className="flex items-center gap-1.5 text-sm text-good-ink">
        <Check size={15} /> É por aqui que os e-mails estão saindo.
      </p>
    ) : (
      <button className="btn btn-primary" disabled={disabled || use.isPending} onClick={() => use.mutate(mode)}>
        Usar esta opção
      </button>
    );
  const option = (mode: MailMode, icon: ReactNode, title: string, text: string, body: ReactNode) => (
    <div className={clsx('rounded-[10px] border', open === mode ? 'border-accent' : 'border-line')}>
      <button type="button" aria-expanded={open === mode} className="flex w-full items-start gap-3 p-4 text-left" onClick={() => setOpen(mode)}>
        <span className="mt-0.5 text-ink-2">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            {title} {data.mode === mode && (mode !== 'platform' || data.platform.ready) && <Tag tone="good">Em uso</Tag>}
          </span>
          <span className="mt-0.5 block text-xs text-ink-3">{text}</span>
        </span>
      </button>
      {open === mode && <div className="border-t border-line p-4">{body}</div>}
    </div>
  );

  return (
    <Card title="De onde saem os e-mails">
      <div className="space-y-3">
        {!data.isPlatform &&
          option(
            'platform',
            <AtSign size={17} />,
            'E-mail do SigmaPi',
            'Pronto para usar, sem configurar nada. Quem recebe vê o nome da sua empresa, e as respostas vão para o seu e-mail de suporte.',
            <>
              <p className="mb-3 text-sm text-ink-2">
                {data.platform.ready ? (
                  <>
                    Endereço: <b>{data.platform.address}</b>
                  </>
                ) : (
                  'Este e-mail ainda está sendo preparado. Até lá, os envios ficam registrados como “não enviado”.'
                )}
              </p>
              {(data.platform.ready || data.mode !== 'platform') && useButton('platform')}
            </>,
          )}
        {option(
          'domain',
          <Globe size={17} />,
          data.isPlatform ? 'Serviço de envio (recomendado)' : 'Endereço do nosso domínio (recomendado)',
          data.isPlatform
            ? 'Resend: uma chave e alguns registros no DNS do domínio.'
            : 'Ex.: avisos@suaempresa.com.br. Funciona com Google, Microsoft, Zoho ou qualquer outro, sem senha: basta criar alguns registros no DNS do domínio.',
          <DomainOption data={data} useButton={useButton('domain', !data.domain?.verified)} />,
        )}
        {option(
          'smtp',
          <Server size={17} />,
          data.isPlatform ? 'Outro servidor de e-mail (SMTP)' : 'Nosso servidor de e-mail (SMTP)',
          'Para quem já tem um servidor ou serviço de envio, com usuário e senha.',
          <SmtpOption data={data} />,
        )}
        {data.isPlatform && data.mode === 'platform' && data.platform.ready && (
          <p className="text-xs text-ink-3">Em uso agora: a configuração feita no servidor (SMTP_URL), com o endereço {data.platform.address}.</p>
        )}
      </div>
    </Card>
  );
}

function DomainOption({ data, useButton }: { data: MailSettings; useButton: ReactNode }) {
  const d = data.domain;
  const [key, setKey] = useState('');
  const [from, setFrom] = useState(d?.from ?? '');
  const saveKey = useMailMutation(() => api.put<MailSettings>('/admin/mail/provider', { apiKey: key.trim() }), () => {
    setKey('');
    return 'Chave salva';
  });
  const setDomain = useMailMutation(() => api.put<MailSettings>('/admin/mail/domain', { from: from.trim() }), 'Endereço salvo');
  const check = useMailMutation(
    () => api.post<MailSettings>('/admin/mail/domain/check'),
    (s) => (s.domain?.verified ? 'Domínio confirmado' : 'Ainda não encontramos todos os registros. Pode levar algumas horas.'),
  );
  const remove = useMailMutation(() => api.del<MailSettings>('/admin/mail/domain'), 'Domínio removido');

  const keyForm = data.isPlatform && (
    <Field label="Chave do Resend" hint={data.domainAvailable ? 'Já existe uma chave salva. Preencha só para trocar.' : 'No Resend, em API Keys, crie uma com permissão "Full access".'}>
      <div className="flex gap-2">
        <input className="input font-mono" type="password" autoComplete="off" placeholder={data.domainAvailable ? '••••••••' : 're_...'} value={key} onChange={(e) => setKey(e.target.value)} />
        <button type="button" className="btn shrink-0" disabled={!key.trim() || saveKey.isPending} onClick={() => saveKey.mutate(undefined)}>
          <KeyRound size={14} /> Salvar chave
        </button>
      </div>
    </Field>
  );
  if (!data.domainAvailable) return data.isPlatform ? keyForm : <p className="text-sm text-ink-2">Esta opção ainda não está disponível. Fale com o suporte para ativá-la.</p>;

  return (
    <>
      {keyForm}
      <Field label="E-mail do remetente" hint="Precisa ser do domínio da empresa. Gmail, Hotmail e outros endereços gratuitos não podem ser autorizados.">
        <div className="flex gap-2">
          <input className="input" type="email" placeholder={data.isPlatform ? 'avisos@sigmapi.com.br' : 'avisos@suaempresa.com.br'} value={from} onChange={(e) => setFrom(e.target.value)} />
          <button type="button" className={clsx('btn shrink-0', !d && 'btn-primary')} disabled={!from.trim() || from.trim() === d?.from || setDomain.isPending} onClick={() => setDomain.mutate(undefined)}>
            {d ? 'Salvar' : 'Continuar'}
          </button>
        </div>
      </Field>
      {d && (
        <>
          <div className="mb-2 flex flex-wrap items-center gap-2 text-sm font-semibold">
            {d.name} {d.verified ? <Tag tone="good">Confirmado</Tag> : <Tag tone="warning">Aguardando os registros</Tag>}
          </div>
          {!d.verified && (
            <p className="mb-3 text-xs text-ink-3">
              Crie estes registros onde o domínio é administrado (Registro.br, Cloudflare, GoDaddy...) e depois clique em verificar. Eles não mexem no e-mail que a empresa já usa.
            </p>
          )}
          <div className="mb-3 space-y-2">
            {d.records.map((r) => (
              <div key={`${r.type}${r.name}${r.value}`} className="rounded-[8px] border border-line bg-surface-2 p-3 text-xs">
                <div className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="font-semibold">
                    Tipo {r.type}
                    {r.priority !== undefined && r.priority !== null && ` · prioridade ${r.priority}`}
                  </span>
                  {r.status === 'verified' ? <Tag tone="good">Encontrado</Tag> : <Tag>Pendente</Tag>}
                </div>
                <CopyLine label="Nome" value={r.name} />
                <CopyLine label="Valor" value={r.value} />
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {d.verified && useButton}
            <button type="button" className={clsx('btn', !d.verified && 'btn-primary')} disabled={check.isPending} onClick={() => check.mutate(undefined)}>
              {check.isPending ? 'Verificando…' : d.verified ? 'Verificar de novo' : 'Já criei, verificar'}
            </button>
            {data.mode !== 'domain' && (
              <button type="button" className="btn btn-ghost" disabled={remove.isPending} onClick={() => remove.mutate(undefined)}>
                Remover domínio
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}

function CopyLine({ label, value }: { label: string; value: string }) {
  const toast = useToast();
  return (
    <div className="flex items-start gap-2 py-0.5">
      <span className="w-10 shrink-0 text-ink-3">{label}</span>
      <span className="min-w-0 flex-1 break-all font-mono">{value}</span>
      <button
        type="button"
        className="shrink-0 text-ink-3 hover:text-ink"
        aria-label={`Copiar ${label.toLowerCase()}`}
        onClick={() => {
          void navigator.clipboard.writeText(value);
          toast('Copiado');
        }}
      >
        <Copy size={13} />
      </button>
    </div>
  );
}

function SmtpOption({ data }: { data: MailSettings }) {
  const s = data.smtp;
  const [f, setF] = useState({ host: s?.host ?? '', port: s?.port ?? 2525, user: s?.user ?? '', password: '', from: s?.from ?? '' });
  const set = (k: keyof typeof f, v: string | number) => setF((x) => ({ ...x, [k]: v }));
  const save = useMailMutation(
    () => api.put<MailSettings>('/admin/mail', { mode: 'smtp', smtp: { ...f, host: f.host.trim(), user: f.user.trim(), from: f.from.trim(), password: f.password || undefined } }),
    () => {
      set('password', '');
      return 'Conectado. Os e-mails passam a sair por este servidor.';
    },
  );
  const samePassword = !!s?.hasPassword && s.host === f.host.trim() && s.user === f.user.trim();
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate(undefined);
      }}
    >
      <div className="grid grid-cols-1 gap-x-4 md:grid-cols-[1fr_140px]">
        <Field label="Servidor">
          <input className="input" required placeholder="smtp.suaempresa.com.br" value={f.host} onChange={(e) => set('host', e.target.value)} />
        </Field>
        <Field label="Porta">
          <select className="input" value={f.port} onChange={(e) => set('port', Number(e.target.value))}>
            {PORTS.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </Field>
      </div>
      {(f.port === 465 || f.port === 587) && (
        <p className="mb-4 rounded-[8px] bg-warning/10 p-3 text-xs text-ink-2">
          A nossa hospedagem pode bloquear as portas 465 e 587, as únicas de Gmail, Microsoft 365 e Zoho Mail. Se a conexão falhar, use a opção acima, do domínio, que funciona com todos eles.
        </p>
      )}
      <div className="grid grid-cols-1 gap-x-4 md:grid-cols-2">
        <Field label="Usuário">
          <input className="input" required autoComplete="off" value={f.user} onChange={(e) => set('user', e.target.value)} />
        </Field>
        <Field label="Senha" hint={samePassword ? 'Vazio mantém a senha salva.' : 'Guardada cifrada. Ninguém consegue vê-la depois.'}>
          <input className="input" type="password" autoComplete="new-password" required={!samePassword} placeholder={samePassword ? '••••••••' : ''} value={f.password} onChange={(e) => set('password', e.target.value)} />
        </Field>
      </div>
      <Field label="E-mail do remetente" hint="Precisa ser um endereço que este servidor deixa usar.">
        <input className="input" type="email" required placeholder="avisos@suaempresa.com.br" value={f.from} onChange={(e) => set('from', e.target.value)} />
      </Field>
      <button className="btn btn-primary" disabled={save.isPending}>
        {save.isPending ? 'Conectando…' : data.mode === 'smtp' ? 'Testar e salvar' : 'Conectar e usar'}
      </button>
    </form>
  );
}

function TestCard({ data }: { data: MailSettings }) {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [to, setTo] = useState(user?.email ?? '');
  const ready = data.mode !== 'platform' || data.platform.ready;
  const test = useMutation({
    mutationFn: () => api.post<{ status: 'sent' | 'failed' | 'skipped'; detail: string | null }>('/admin/notifications/test-email', { to: to.trim() }),
    onSettled: () => qc.invalidateQueries({ queryKey: ['mail'] }),
  });
  const from = data.mode === 'smtp' ? data.smtp?.from : data.mode === 'domain' ? data.domain?.from : data.platform.address;
  return (
    <Card title="Testar o envio">
      <p className="mb-3 text-sm text-ink-2">{ready ? <>Envia uma mensagem de teste de <b>{from}</b>, com a sua marca.</> : 'Escolha e configure uma forma de envio para poder testar.'}</p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          test.mutate();
        }}
      >
        <Field label="Enviar para">
          <input className="input" type="email" required value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
        <button className="btn" disabled={!ready || !to.trim() || test.isPending}>
          <Send size={14} /> {test.isPending ? 'Enviando…' : 'Enviar teste'}
        </button>
      </form>
      {test.data?.status === 'sent' && <p className="mt-3 text-sm text-good-ink">Enviado. Confira a caixa de entrada e o spam.</p>}
      {test.data && test.data.status !== 'sent' && <p className="mt-3 break-words text-sm text-critical">{test.data.detail ?? 'Não foi enviado.'}</p>}
      {test.error && <p className="mt-3 text-sm text-critical">{(test.error as Error).message}</p>}
    </Card>
  );
}
