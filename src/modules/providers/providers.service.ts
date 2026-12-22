import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { Events } from '../../common/events.js';
import { runAsSystem } from '../../common/tenancy/tenant-context.js';
import { Not, Repository } from 'typeorm';
import { CreateProviderConnectionDto, UpdateProviderConnectionDto } from './dto/provider-connection.dto.js';
import { FIELD_PROVIDER, ProviderConnection } from './entities/provider-connection.entity.js';
import { ProviderContext } from './provider-adapter.interface.js';
import { ProviderRegistry } from './provider-registry.service.js';

@Injectable()
export class ProvidersService {
  constructor(
    @InjectRepository(ProviderConnection) private readonly repo: Repository<ProviderConnection>,
    private readonly registry: ProviderRegistry,
    private readonly events: EventEmitter2,
  ) {}

  findAll() {
    return this.repo.find({ where: { providerCode: Not(FIELD_PROVIDER) }, order: { createdAt: 'ASC' } });
  }

  async findOne(id: string) {
    const c = await this.repo.findOne({ where: { id } });
    if (!c) throw new NotFoundException('Conexão não encontrada');
    return c;
  }

  async create(dto: CreateProviderConnectionDto) {
    if (!this.registry.has(dto.providerCode)) {
      throw new BadRequestException(`Provedor desconhecido: ${dto.providerCode}`);
    }
    const settings = await this.prepareSettings(dto.providerCode, dto.settings ?? {});
    const saved = await this.repo.save(
      this.repo.create({
        ...dto,
        credentials: dto.credentials ?? {},
        settings,
        webhookSecret: dto.webhookSecret ?? null,
      }),
    );
    this.events.emit(Events.CONNECTION_CHANGED, { connectionId: saved.id });
    return this.findOne(saved.id);
  }

  async update(id: string, dto: UpdateProviderConnectionDto) {
    const conn = await this.loadWithSecrets(id);
    const { credentials, ...rest } = dto;
    if (rest.settings) rest.settings = await this.prepareSettings(rest.providerCode ?? conn.providerCode, rest.settings);
    Object.assign(conn, rest);
    // Credenciais são mescladas: o painel envia só as que mudaram (valor vazio apaga a chave).
    if (credentials) {
      const merged: Record<string, string> = { ...(conn.credentials ?? {}), ...credentials };
      for (const [k, v] of Object.entries(merged)) if (v === '') delete merged[k];
      conn.credentials = merged;
    }
    // Configuração alterada: libera a próxima coleta sem esperar o intervalo/espera de erro.
    conn.nextSyncAt = null;
    conn.failureCount = 0;
    await this.repo.save(conn);
    this.events.emit(Events.CONNECTION_CHANGED, { connectionId: id });
    return this.findOne(id);
  }

  private async prepareSettings(providerCode: string, settings: Record<string, unknown>) {
    const adapter = this.registry.get(providerCode);
    if (!adapter.prepareSettings) return settings;
    try {
      return await adapter.prepareSettings(settings);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : String(err));
    }
  }

  async remove(id: string) {
    await this.repo.delete(id);
    this.events.emit(Events.CONNECTION_CHANGED, { connectionId: id });
  }

  /** Carrega a conexão incluindo credenciais (colunas com select: false). */
  async loadWithSecrets(id: string): Promise<ProviderConnection> {
    const conn = await this.repo
      .createQueryBuilder('c')
      .addSelect(['c.credentials', 'c.webhookSecret'])
      .where('c.id = :id', { id })
      .getOne();
    if (!conn) throw new NotFoundException('Conexão não encontrada');
    return conn;
  }

  /** Todas as empresas: usado pelas rotinas de coleta, que depois trabalham empresa por empresa. */
  async listEnabledWithSecrets(): Promise<ProviderConnection[]> {
    return runAsSystem(() =>
      this.repo
        .createQueryBuilder('c')
        .addSelect(['c.credentials', 'c.webhookSecret'])
        .where('c.enabled = true')
        .getMany(),
    );
  }

  buildContext(conn: ProviderConnection): ProviderContext {
    return { connection: conn, credentials: conn.credentials ?? {}, settings: conn.settings ?? {} };
  }

  /** Mescla chaves em `settings` sem tocar no resto (estado gravado pelas rotinas de envio). */
  async patchSettings(id: string, patch: Record<string, unknown>) {
    await this.repo.query(`UPDATE provider_connections SET settings = settings || $2::jsonb WHERE id = $1`, [id, JSON.stringify(patch)]);
  }

  async markSync(
    id: string,
    patch: Partial<Pick<ProviderConnection, 'lastSyncAt' | 'syncCursor' | 'lastError' | 'nextSyncAt' | 'failureCount' | 'health'>>,
  ) {
    await this.repo.update(id, patch as Parameters<Repository<ProviderConnection>['update']>[1]);
  }
}
