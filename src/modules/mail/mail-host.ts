import { lookup } from 'dns/promises';
import { BlockList, isIP } from 'net';

/** Portas aceitas para servidor de e-mail da empresa. */
export const SMTP_PORTS = [465, 587, 2465, 2525, 2587];
/** Portas em que a conexão já começa cifrada; nas outras, exige STARTTLS. */
export const implicitTls = (port: number) => port === 465 || port === 2465;
/** Muitas hospedagens (a de produção inclusive) bloqueiam a saída nestas portas. */
export const isOftenBlocked = (port: number) => port === 465 || port === 587;

const internal = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) internal.addSubnet(net, bits, 'ipv4');

export function isPublicAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return !internal.check(ip, 'ipv4');
  // IPv6: só o espaço global (2000::/3), fora 6to4 e Teredo, que embutem endereços IPv4.
  return v === 6 && /^[23][0-9a-f]{3}:/i.test(ip) && !/^2002:/i.test(ip) && !/^2001:0{0,4}:/i.test(ip);
}

/**
 * Endereço do servidor informado pela empresa. Recusa a rede interna, para ninguém usar a tela de
 * e-mail para alcançar o banco ou outros serviços; quem conecta usa o IP devolvido, já conferido.
 */
export async function resolvePublicHost(host: string): Promise<string> {
  const found = await lookup(host, { all: true, verbatim: true }).catch(() => []);
  if (!found.length) throw new Error(`O servidor ${host} não foi encontrado. Confira o endereço.`);
  const pick = found.find((a) => a.family === 4) ?? found[0];
  if (!isPublicAddress(pick.address)) throw new Error(`O servidor ${host} não é um endereço público da internet.`);
  return pick.address;
}
