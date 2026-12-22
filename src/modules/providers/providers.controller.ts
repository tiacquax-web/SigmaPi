import { BadGatewayException, BadRequestException, Body, Controller, HttpException, Delete, Get, NotFoundException, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { ManualReadingsBatchDto } from '../readings/dto/reading.dto.js';
import { IngestionService } from '../readings/ingestion.service.js';
import { CreateProviderConnectionDto, UpdateProviderConnectionDto } from './dto/provider-connection.dto.js';
import { ProviderRegistry } from './provider-registry.service.js';
import { ProvidersService } from './providers.service.js';
import { SyncService } from './sync.service.js';
import { BatchImportService } from './batch/batch-import.service.js';
import { MqttIngestService } from './mqtt/mqtt-ingest.service.js';
import { AcquaxExportService } from './acquax/acquax-export.service.js';
import { Audit } from '../audit/audit.decorator.js';

type PanelRequest = { user?: { isPlatformAdmin?: boolean } };

@ApiTags('Gestão: Provedores e conexões')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin')
export class ProvidersController {
  constructor(
    private readonly registry: ProviderRegistry,
    private readonly providers: ProvidersService,
    private readonly sync: SyncService,
    private readonly ingestion: IngestionService,
    private readonly batch: BatchImportService,
    private readonly mqtt: MqttIngestService,
    private readonly acquax: AcquaxExportService,
  ) {}

  /** Integrações da plataforma não existem para as empresas clientes: 404, como um id inexistente. */
  private async visibleConnection(id: string, req: PanelRequest) {
    const conn = await this.providers.findOne(id);
    if (!this.registry.visible(conn.providerCode, !!req.user?.isPlatformAdmin)) throw new NotFoundException('Conexão não encontrada');
    return conn;
  }

  private assertProvider(code: string | undefined, req: PanelRequest) {
    if (code && !this.registry.visible(code, !!req.user?.isPlatformAdmin)) throw new BadRequestException(`Provedor desconhecido: ${code}`);
  }

  @Get('providers')
  listProviders(@Req() req: PanelRequest) {
    return this.registry.list(!!req.user?.isPlatformAdmin);
  }

  @Get('connections')
  async list(@Req() req: PanelRequest) {
    const all = await this.providers.findAll();
    return all.filter((c) => this.registry.visible(c.providerCode, !!req.user?.isPlatformAdmin));
  }

  @Get('connections/:id')
  get(@Param('id', ParseUUIDPipe) id: string, @Req() req: PanelRequest) {
    return this.visibleConnection(id, req);
  }

  @Post('connections')
  create(@Body() dto: CreateProviderConnectionDto, @Req() req: PanelRequest) {
    this.assertProvider(dto.providerCode, req);
    return this.providers.create(dto);
  }

  @Patch('connections/:id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateProviderConnectionDto, @Req() req: PanelRequest) {
    await this.visibleConnection(id, req);
    this.assertProvider(dto.providerCode, req);
    return this.providers.update(id, dto);
  }

  @Delete('connections/:id')
  async remove(@Param('id', ParseUUIDPipe) id: string, @Req() req: PanelRequest) {
    // Id inexistente continua sem erro (exclusão repetida).
    const conn = await this.providers.findOne(id).catch(() => null);
    if (conn) await this.visibleConnection(id, req);
    return this.providers.remove(id);
  }

  @Post('connections/:id/test')
  async test(@Param('id', ParseUUIDPipe) id: string, @Req() req: PanelRequest) {
    await this.visibleConnection(id, req);
    const conn = await this.providers.loadWithSecrets(id);
    let report;
    try {
      report = await this.registry.get(conn.providerCode).testConnection(this.providers.buildContext(conn));
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw new BadGatewayException(err instanceof Error ? err.message : String(err));
    }
    if (report?.health) await this.providers.markSync(id, { health: report.health });
    return { ok: true, ...(report ?? {}) };
  }

  @Audit('Sincronizou a integração', { entity: 'connection' })
  @Post('connections/:id/sync')
  async syncNow(@Param('id', ParseUUIDPipe) id: string, @Req() req: PanelRequest) {
    try {
      // Integração de saída: "sincronizar" = enviar agora.
      const conn = await this.visibleConnection(id, req);
      if (this.registry.get(conn.providerCode).capabilities.outbound) return await this.acquax.runById(id);
      return await this.sync.syncById(id);
    } catch (err) {
      if (err instanceof HttpException) throw err;
      // Falha do provedor (chave recusada, fora do ar...): mostra a causa em vez de "erro interno".
      throw new BadGatewayException(err instanceof Error ? err.message : String(err));
    }
  }

  /** Integração de saída: envia agora os medidores dos condomínios ligados (fora das 7h e 19h). */
  @Audit('Enviou os medidores', { entity: 'connection' })
  @Post('connections/:id/outbound/meters')
  async outboundMeters(@Param('id', ParseUUIDPipe) id: string, @Req() req: PanelRequest) {
    try {
      const conn = await this.visibleConnection(id, req);
      if (!this.registry.get(conn.providerCode).capabilities.outbound) throw new BadRequestException('Esta conexão não envia dados');
      return await this.acquax.runMetersById(id);
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw new BadGatewayException(err instanceof Error ? err.message : String(err));
    }
  }

  /** Consulta agora o status de saúde do serviço do provedor (quando a API dele informa). */
  @Post('connections/:id/health')
  async checkHealth(@Param('id', ParseUUIDPipe) id: string, @Req() req: PanelRequest) {
    await this.visibleConnection(id, req);
    return this.sync.checkHealth(id);
  }

  /** Integração Batch: busca agora os arquivos novos no bucket da conexão. */
  @Audit('Importou os arquivos do bucket', { entity: 'connection' })
  @Post('connections/:id/batch/import')
  async batchImport(@Param('id', ParseUUIDPipe) id: string, @Req() req: PanelRequest) {
    await this.visibleConnection(id, req);
    return this.batch.runById(id);
  }

  /** Arquivos Batch já processados (com erro, se houver). */
  @Get('connections/:id/batch/files')
  async batchFiles(@Param('id', ParseUUIDPipe) id: string, @Req() req: PanelRequest) {
    await this.visibleConnection(id, req);
    return this.batch.listFiles(id);
  }

  /** Esquece um arquivo para reimportá-lo na próxima rodada. */
  @Audit('Liberou um arquivo para nova importação', { entity: 'connection' })
  @Delete('connections/:id/batch/files/:fileId')
  async batchForget(@Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string, @Req() req: PanelRequest) {
    await this.visibleConnection(id, req);
    return this.batch.forget(id, fileId);
  }

  /** Situação das conexões MQTT ativas. */
  @Get('mqtt/status')
  mqttStatus() {
    return this.mqtt.status();
  }

  /** Importação manual (planilhas, leituras de campo, testes). */
  @Audit('Importou leituras', { entity: 'connection', detail: (req) => `${(req.body?.readings as unknown[]).length} leituras` })
  @Post('connections/:id/readings')
  async importReadings(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ManualReadingsBatchDto, @Req() req: PanelRequest) {
    await this.visibleConnection(id, req);
    const inserted = await this.ingestion.ingest(id, dto.readings);
    return { received: dto.readings.length, inserted };
  }
}
