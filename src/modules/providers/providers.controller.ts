import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, UseGuards } from '@nestjs/common';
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
    await this.registry.get(conn.providerCode).testConnection(this.providers.buildContext(conn));
    return { ok: true };
  }

  @Post('connections/:id/sync')
  syncNow(@Param('id', ParseUUIDPipe) id: string) {
    return this.sync.syncById(id);
  }

  /** Integração Batch: busca agora os arquivos novos no bucket da conexão. */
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
  @Post('connections/:id/readings')
  async importReadings(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ManualReadingsBatchDto) {
    await this.providers.findOne(id);
    const inserted = await this.ingestion.ingest(id, dto.readings);
    return { received: dto.readings.length, inserted };
  }
}
