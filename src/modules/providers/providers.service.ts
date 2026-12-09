import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CreateProviderConnectionDto, UpdateProviderConnectionDto } from './dto/provider-connection.dto.js';
import { ProviderConnection } from './entities/provider-connection.entity.js';
import { ProviderContext } from './provider-adapter.interface.js';
import { ProviderRegistry } from './provider-registry.service.js';

@Injectable()
export class ProvidersService {
  constructor(
    @InjectRepository(ProviderConnection) private readonly repo: Repository<ProviderConnection>,
    private readonly registry: ProviderRegistry,
  ) {}

  findAll() {
    return this.repo.find({ order: { createdAt: 'ASC' } });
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
    const saved = await this.repo.save(
      this.repo.create({
        ...dto,
        credentials: dto.credentials ?? {},
        settings: dto.settings ?? {},
        webhookSecret: dto.webhookSecret ?? null,
      }),
    );
    return this.findOne(saved.id);
  }

  async update(id: string, dto: UpdateProviderConnectionDto) {
    const conn = await this.loadWithSecrets(id);
    Object.assign(conn, dto);
    await this.repo.save(conn);
    return this.findOne(id);
  }

  async remove(id: string) {
    await this.repo.delete(id);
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

  async listEnabledWithSecrets(): Promise<ProviderConnection[]> {
    return this.repo
      .createQueryBuilder('c')
      .addSelect(['c.credentials', 'c.webhookSecret'])
      .where('c.enabled = true')
      .getMany();
  }

  buildContext(conn: ProviderConnection): ProviderContext {
    return { connection: conn, credentials: conn.credentials ?? {}, settings: conn.settings ?? {} };
  }

  async markSync(id: string, patch: Partial<Pick<ProviderConnection, 'lastSyncAt' | 'syncCursor' | 'lastError'>>) {
    await this.repo.update(id, patch);
  }
}
