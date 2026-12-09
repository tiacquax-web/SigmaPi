import { Injectable, NotFoundException } from '@nestjs/common';
import { runAsSystem } from '../../common/tenancy/tenant-context.js';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'crypto';
import { Repository } from 'typeorm';
import { CreateApiKeyDto } from './dto/api-key.dto.js';
import { ApiKey } from './entities/api-key.entity.js';

const PREFIX = 'sk_sigmapi_';

export function hashKey(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

@Injectable()
export class ApiKeysService {
  constructor(@InjectRepository(ApiKey) private readonly repo: Repository<ApiKey>) {}

  list() {
    return this.repo.find({ order: { createdAt: 'DESC' } });
  }

  /** Gera a chave. O valor completo só é devolvido nesta resposta. */
  async create(dto: CreateApiKeyDto): Promise<{ key: string; apiKey: ApiKey }> {
    const key = PREFIX + randomBytes(24).toString('base64url');
    const apiKey = await this.repo.save(
      this.repo.create({
        name: dto.name,
        scopes: dto.scopes,
        expiresAt: dto.expiresAt ?? null,
        prefix: key.slice(0, PREFIX.length + 4),
        keyHash: hashKey(key),
      }),
    );
    const { keyHash: _omit, ...safe } = apiKey;
    return { key, apiKey: safe as ApiKey };
  }

  async revoke(id: string) {
    const res = await this.repo.update(id, { enabled: false });
    if (!res.affected) throw new NotFoundException('Chave não encontrada');
  }

  /** Valida a chave recebida; devolve null se inválida, desabilitada ou expirada. */
  /** Procura a chave em todas as empresas; quem chama passa a agir na empresa dona da chave. */
  validate(key: string): Promise<ApiKey | null> {
    if (!key?.startsWith(PREFIX)) return Promise.resolve(null);
    return runAsSystem(async () => {
      const apiKey = await this.repo.findOne({ where: { keyHash: hashKey(key), enabled: true } });
      if (!apiKey) return null;
      if (apiKey.expiresAt && apiKey.expiresAt < new Date()) return null;
      // Atualiza o "último uso" sem bloquear a requisição.
      void this.repo.update(apiKey.id, { lastUsedAt: new Date() });
      return apiKey;
    });
  }
}
