import axios, { AxiosInstance, CreateAxiosDefaults } from 'axios';
import { lookup as dnsLookup, LookupAddress, LookupOptions } from 'node:dns';
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import { BlockList, isIP } from 'node:net';

/**
 * Chamadas HTTP para endereços digitados pelas empresas clientes. O servidor nunca pode ser usado
 * para alcançar a rede interna (banco, outros containers, metadados da nuvem), então endereços
 * privados são recusados na hora da conexão, já com o IP resolvido.
 */
const blocked = new BlockList();
for (const [net, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv4');
}
for (const [net, prefix] of [
  ['::', 96],
  ['64:ff9b::', 96],
  ['2002::', 16],
  ['fc00::', 7],
  ['fe80::', 10],
  ['ff00::', 8],
] as const) {
  blocked.addSubnet(net, prefix, 'ipv6');
}

/** Só para testes e instalações próprias em que o medidor fica na mesma rede do servidor. */
const allowPrivate = () => process.env.ALLOW_PRIVATE_PROVIDER_HOSTS === 'true';

export function isPrivateAddress(ip: string): boolean {
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) return isPrivateAddress(mapped[1]);
  const family = isIP(ip);
  if (!family) return true;
  return blocked.check(ip, family === 6 ? 'ipv6' : 'ipv4');
}

export class BlockedAddressError extends Error {
  constructor(host: string) {
    super(`Endereço não permitido: ${host} fica na rede interna`);
  }
}

/** Confere protocolo e host de um endereço digitado. Não resolve DNS: isso é feito na conexão. */
export function assertAllowedUrl(raw: string, protocols: string[] = ['https:', 'http:']): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`Endereço inválido: ${raw.slice(0, 200)}`);
  }
  if (!protocols.includes(url.protocol)) {
    throw new Error(`Endereço precisa começar com ${protocols.map((p) => `${p}//`).join(' ou ')}`);
  }
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (!host) throw new Error('Endereço sem servidor');
  if (!allowPrivate() && (/^localhost\.?$|\.(local|internal|localhost)\.?$/i.test(host) || (isIP(host) && isPrivateAddress(host)))) {
    throw new BlockedAddressError(host);
  }
  return url;
}

type LookupCallback = (err: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;

function guardedLookup(hostname: string, options: LookupOptions, callback: LookupCallback): void {
  dnsLookup(hostname, { ...options, all: true }, (err, list) => {
    if (err) return callback(err, '');
    if (!allowPrivate() && list.some((a) => isPrivateAddress(a.address))) return callback(new BlockedAddressError(hostname), '');
    if (options.all) return callback(null, list);
    callback(null, list[0].address, list[0].family);
  });
}

/** Resolve o host agora e recusa se apontar para a rede interna (para clientes que não usam agent, como o MQTT). */
export function assertPublicHost(hostname: string): Promise<void> {
  const host = hostname.replace(/^\[|\]$/g, '');
  if (allowPrivate()) return Promise.resolve();
  if (isIP(host)) return isPrivateAddress(host) ? Promise.reject(new BlockedAddressError(host)) : Promise.resolve();
  return new Promise((resolve, reject) => {
    guardedLookup(host, { all: true }, (err) => {
      if (err instanceof BlockedAddressError) reject(err);
      else if (err) reject(new Error(`Servidor não encontrado: ${host}`));
      else resolve();
    });
  });
}

const httpAgent = new HttpAgent({ lookup: guardedLookup as never });
const httpsAgent = new HttpsAgent({ lookup: guardedLookup as never });

export function safeHttpClient(config: CreateAxiosDefaults = {}): AxiosInstance {
  const client = axios.create({
    timeout: 20_000,
    maxContentLength: 20 * 1024 * 1024,
    ...config,
    httpAgent,
    httpsAgent,
    proxy: false,
    // Redirecionamento levaria a credencial para outro endereço sem conferência.
    maxRedirects: 0,
  });
  client.interceptors.request.use((req) => {
    assertAllowedUrl(client.getUri(req));
    return req;
  });
  return client;
}
