import { isOftenBlocked } from './mail-host.js';

type SmtpError = Error & { code?: string; responseCode?: number; command?: string };

/** Recusa temporária do servidor (limite por segundo, ocupado): vale tentar de novo. */
export function isTemporary(e: unknown): boolean {
  const code = (e as SmtpError)?.responseCode;
  return code !== undefined && code >= 400 && code < 500 && (e as SmtpError).code !== 'EAUTH';
}

/** Erro de envio em português, dizendo o que fazer. */
export function explainMailError(e: unknown, port?: number): string {
  const err = e as SmtpError;
  const msg = err?.message ?? String(e);
  const said = ` (resposta do servidor: ${msg.slice(0, 300)})`;
  if (err?.code === 'EAUTH') return `Usuário ou senha recusados. Em contas com verificação em duas etapas, use uma senha de aplicativo.${said}`;
  if (/certificate|self.signed|altname/i.test(msg)) return `O certificado de segurança do servidor não é válido para este endereço.${said}`;
  if (err?.code === 'ETLS' || /STARTTLS|wrong version number/i.test(msg)) return `O servidor não aceitou conexão segura nesta porta.${said}`;
  if (err?.responseCode === undefined && ['ETIMEDOUT', 'ECONNECTION', 'ESOCKET', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH'].includes(err?.code ?? '')) {
    return port && isOftenBlocked(port)
      ? `Sem conexão na porta ${port}. A nossa hospedagem pode bloquear essa porta: use a 2525 ou a 2587, se o seu provedor tiver, ou escolha "Endereço do nosso domínio", que não usa senha.`
      : `Sem conexão com o servidor de e-mail${port ? ` na porta ${port}` : ''}. Confira o endereço e a porta.`;
  }
  if (err?.code === 'EENVELOPE' || err?.code === 'EMESSAGE') return `O servidor recusou o remetente, o destinatário ou a mensagem.${said}`;
  return msg.slice(0, 500);
}
