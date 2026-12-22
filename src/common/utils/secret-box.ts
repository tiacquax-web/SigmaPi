import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';

/**
 * Cifra segredos guardados no banco (AES-256-GCM). `context` amarra o valor ao dono (ex.: id da
 * empresa): copiado para outro registro, ele não abre.
 */
export class SecretBox {
  private readonly key: Buffer;

  constructor(material: string) {
    if (!material) throw new Error('Chave para cifrar segredos ausente');
    this.key = Buffer.from(hkdfSync('sha256', material, 'sigmapi', 'secret-box', 32));
  }

  seal(plain: string, context: string): string {
    const iv = randomBytes(12);
    const c = createCipheriv('aes-256-gcm', this.key, iv).setAAD(Buffer.from(context));
    const body = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
    return `v1.${Buffer.concat([iv, c.getAuthTag(), body]).toString('base64url')}`;
  }

  /** Lança erro se a chave do servidor mudou ou se o valor foi alterado. */
  open(sealed: string, context: string): string {
    const raw = Buffer.from(sealed.replace(/^v1\./, ''), 'base64url');
    const d = createDecipheriv('aes-256-gcm', this.key, raw.subarray(0, 12), { authTagLength: 16 }).setAAD(Buffer.from(context));
    d.setAuthTag(raw.subarray(12, 28));
    return Buffer.concat([d.update(raw.subarray(28)), d.final()]).toString('utf8');
  }
}
