import { lookup as dnsLookup } from 'dns';
import { get } from 'https';
import { BlockList, isIP, type LookupFunction } from 'net';

const blocked = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 3]] as const) blocked.addSubnet(net, bits, 'ipv4');

/** Endereço da internet pública. De IPv6 só a faixa pública (2000::/3), sem os túneis que embutem IPv4. */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return !blocked.check(ip, 'ipv4');
  if (family !== 6) return false;
  return /^[23][0-9a-f]{3}:/i.test(ip) && !/^(2002:|2001:0{0,4}:)/i.test(ip);
}

/** Confere o endereço na hora da conexão, para um domínio não apontar para a rede interna do servidor. */
const publicLookup: LookupFunction = (hostname, options, cb) =>
  dnsLookup(hostname, { ...options, all: true }, (err, list) => {
    const ok = (list ?? []).filter((a) => isPublicAddress(a.address));
    if (err || !ok.length) return cb(err ?? new Error('Endereço não permitido'), '', 4);
    if (options.all) (cb as unknown as (e: null, l: typeof ok) => void)(null, ok);
    else cb(null, ok[0].address, ok[0].family);
  });

/** Baixa a logo informada como URL https: só internet pública, sem redirecionar, com limite de tamanho e tempo. */
export function fetchImage(url: string, maxBytes = 2 * 1024 * 1024, timeoutMs = 5000): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const host = u.hostname.replace(/^\[|\]$/g, '');
    if (u.protocol !== 'https:' || (isIP(host) && !isPublicAddress(host))) return reject(new Error('Endereço não permitido'));
    const req = get(u, { lookup: publicLookup, signal: AbortSignal.timeout(timeoutMs), headers: { accept: 'image/*' } }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > maxBytes) req.destroy(new Error('Imagem muito grande'));
        else chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}
