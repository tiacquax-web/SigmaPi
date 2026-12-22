import { lookup as dnsLookup } from 'dns';
import { get } from 'https';
import { BlockList, isIP, LookupFunction } from 'net';
import { inflateSync } from 'zlib';

export interface LogoImage {
  data: Buffer;
  format: 'png' | 'jpeg';
  width: number;
  height: number;
}

const MAX_BYTES = 1_000_000;

/** Endereços internos: o servidor nunca busca um logo neles. */
const internal = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12],
  ['192.0.0.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) internal.addSubnet(net, bits, 'ipv4');

/** Só IPv4 público (IPv6 fica de fora: evita os vários jeitos de embutir um IPv4 interno). */
export function isPublicAddress(ip: string): boolean {
  return isIP(ip) === 4 && !internal.check(ip, 'ipv4');
}

/** Confere o IP na própria resolução usada pela conexão, para o DNS não poder mudar no meio. */
const publicLookup: LookupFunction = (host, options, cb) => {
  dnsLookup(host, { family: 4, all: true }, (err, addrs) => {
    if (err) return cb(err, '', 4);
    const ok = addrs.filter((a) => isPublicAddress(a.address));
    if (!ok.length) return cb(new Error('Endereço do logo não permitido'), '', 4);
    if (options.all) return cb(null, ok);
    cb(null, ok[0].address, 4);
  });
};

/**
 * Confere o PNG inteiro. O gerador de PDF descompacta a imagem depois, fora do nosso controle de
 * erros: um arquivo corrompido (ou uma "bomba" de compressão) não pode chegar até ele.
 */
function validPng(data: Buffer, width: number, height: number): boolean {
  const [depth, color, interlaced] = [data[24], data[25], data[28]];
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[color];
  if (!width || !height || width * height > 16_000_000 || !channels || interlaced) return false;
  const idat: Buffer[] = [];
  for (let p = 8; p + 12 <= data.length; ) {
    const size = data.readUInt32BE(p);
    const type = data.toString('latin1', p + 4, p + 8);
    if (p + 12 + size > data.length) return false;
    if (type === 'IDAT') idat.push(data.subarray(p + 8, p + 8 + size));
    if (type === 'IEND') {
      const expected = height * (1 + Math.ceil((width * channels * depth) / 8));
      try {
        return inflateSync(Buffer.concat(idat), { maxOutputLength: expected + 1024 }).length >= expected;
      } catch {
        return false;
      }
    }
    p += 12 + size;
  }
  return false;
}

/** Dimensões e formato a partir dos bytes (PNG e JPEG, os que e-mail, PDF e Excel aceitam). */
export function parseImage(data: Buffer): LogoImage | null {
  if (data.length > 24 && data.readUInt32BE(0) === 0x89504e47 && data.toString('latin1', 12, 16) === 'IHDR') {
    const [width, height] = [data.readUInt32BE(16), data.readUInt32BE(20)];
    return validPng(data, width, height) ? { data, format: 'png', width, height } : null;
  }
  if (data.length > 4 && data.readUInt16BE(0) === 0xffd8) {
    let p = 2;
    while (p + 9 < data.length) {
      if (data[p] !== 0xff) return null;
      const marker = data[p + 1];
      if (marker === 0xff) {
        p++;
        continue;
      }
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        const [height, width] = [data.readUInt16BE(p + 5), data.readUInt16BE(p + 7)];
        return width && height ? { data, format: 'jpeg', width, height } : null;
      }
      p += 2 + data.readUInt16BE(p + 2);
    }
  }
  return null;
}

/** Baixa uma imagem https da internet pública, com limite de tamanho e tempo. */
export function downloadImage(url: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const u = new URL(url);
    const host = u.hostname.replace(/^\[|\]$/g, '');
    // Com IP direto na URL o Node não chama o lookup: confere aqui.
    if (u.protocol !== 'https:' || (isIP(host) && !isPublicAddress(host))) return reject(new Error('Endereço do logo não permitido'));
    const req = get(u, { lookup: publicLookup, signal: AbortSignal.timeout(6000) }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`Logo respondeu HTTP ${res.statusCode}`));
      }
      const chunks: Buffer[] = [];
      let size = 0;
      res.on('data', (c: Buffer) => {
        size += c.length;
        if (size > MAX_BYTES) return void req.destroy(new Error('Logo muito grande'));
        chunks.push(c);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('error', reject);
  });
}

/** Lê o logo (data URL ou https). Formato que e-mail/PDF não aceitam (SVG, WebP) devolve null. */
export async function loadLogo(url: string): Promise<LogoImage | null> {
  const inline = url.match(/^data:image\/[a-z+]+;base64,(.+)$/s);
  return parseImage(inline ? Buffer.from(inline[1], 'base64') : await downloadImage(url));
}
