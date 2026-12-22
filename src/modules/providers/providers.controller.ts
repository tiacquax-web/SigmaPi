import { BadGatewayException, Body, Controller, HttpException, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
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

  @Get('providers')
  listProviders() {
    return this.registry.list();
  }

  @Get('connections')
  list() {
    return this.providers.findAll();
  }

  @Get('connections/:id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.providers.findOne(id);
  }

  @Post('connections')
  create(@Body() dto: CreateProviderConnectionDto) {
    return this.providers.create(dto);
  }

  @Patch('connections/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateProviderConnectionDto) {
    return this.providers.update(id, dto);
  }

  @Delete('connections/:id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.providers.remove(id);
  }

  @Post('connections/:id/test')
  async test(@Param('id', ParseUUIDPipe) id: string) {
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
  async syncNow(@Param('id', ParseUUIDPipe) id: string) {
    try {
      // Integração de saída (AcquaX Control): "sincronizar" = enviar agora.
      const conn = await this.providers.findOne(id);
      if (this.registry.get(conn.providerCode).capabilities.outbound) return await this.acquax.runById(id);
      return await this.sync.syncById(id);
    } catch (err) {
      if (err instanceof HttpException) throw err;
      // Falha do provedor (chave recusada, fora do ar...): mostra a causa em vez de "erro interno".
      throw new BadGatewayException(err instanceof Error ? err.message : String(err));
    }
  }

  /** AcquaX Control: envia agora os medidores dos condomínios ligados (fora das 7h e 19h). */
  @Audit('Enviou os medidores ao AcquaX Control', { entity: 'connection' })
  @Post('connections/:id/acquax/meters')
  async acquaxMeters(@Param('id', ParseUUIDPipe) id: string) {
    try {
      return await this.acquax.runMetersById(id);
    } catch (err) {
      if (err instanceof HttpException) throw err;
      throw new BadGatewayException(err instanceof Error ? err.message : String(err));
    }
  }

  /** Consulta agora o status de saúde do serviço do provedor (quando a API dele informa). */
  @Post('connections/:id/health')
  checkHealth(@Param('id', ParseUUIDPipe) id: string) {
    return this.sync.checkHealth(id);
  }

  /** Integração Batch: busca agora os arquivos novos no bucket da conexão. */
  @Audit('Importou os arquivos do bucket', { entity: 'connection' })
  @Post('connections/:id/batch/import')
  batchImport(@Param('id', ParseUUIDPipe) id: string) {
    return this.batch.runById(id);
  }

  /** Arquivos Batch já processados (com erro, se houver). */
  @Get('connections/:id/batch/files')
  batchFiles(@Param('id', ParseUUIDPipe) id: string) {
    return this.batch.listFiles(id);
  }

  /** Esquece um arquivo para reimportá-lo na próxima rodada. */
  @Audit('Liberou um arquivo para nova importação', { entity: 'connection' })
  @Delete('connections/:id/batch/files/:fileId')
  batchForget(@Param('id', ParseUUIDPipe) id: string, @Param('fileId', ParseUUIDPipe) fileId: string) {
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
  async importReadings(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ManualReadingsBatchDto) {
    await this.providers.findOne(id);
    const inserted = await this.ingestion.ingest(id, dto.readings);
    return { received: dto.readings.length, inserted };
  }
}
