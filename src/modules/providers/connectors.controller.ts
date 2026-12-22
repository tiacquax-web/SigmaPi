import { BadGatewayException, BadRequestException, Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { Audit } from '../audit/audit.decorator.js';
import { DevicesService } from '../devices/devices.service.js';
import { IngestionService } from '../readings/ingestion.service.js';
import { GENERIC_CODE, GenericAdapter } from './adapters/generic.adapter.js';
import { expandRecords, listFields, suggestMapping } from './adapters/generic/generic-mapper.js';
import { GENERIC_TEMPLATES } from './adapters/generic/generic-templates.js';
import { ConnectorPreviewDto, ConnectorRowsDto, ConnectorSampleDto } from './dto/connector.dto.js';
import type { ProviderConnection } from './entities/provider-connection.entity.js';
import { InboxService } from './inbox.service.js';
import { ProviderAlarmsService } from './provider-alarms.service.js';
import { ProvidersService } from './providers.service.js';

/** Conector configurável: exemplos, teste do mapeamento e importação de planilhas. */
@ApiTags('Gestão: Conector configurável')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin/connectors')
export class ConnectorsController {
  constructor(
    private readonly generic: GenericAdapter,
    private readonly providers: ProvidersService,
    private readonly devices: DevicesService,
    private readonly ingestion: IngestionService,
    private readonly alarms: ProviderAlarmsService,
    private readonly inbox: InboxService,
  ) {}

  @Get('templates')
  templates() {
    return GENERIC_TEMPLATES;
  }

  /** Chama a API informada uma vez e devolve a resposta, com uma sugestão de mapeamento. */
  @Post('sample')
  @HttpCode(200)
  async sample(@Body() dto: ConnectorSampleDto) {
    const settings = await this.settings(dto.settings);
    let credentials = dto.credentials ?? {};
    if (dto.connectionId) {
      const conn = await this.providers.loadWithSecrets(dto.connectionId);
      // Credencial guardada só vale para o servidor em que ela já é usada.
      const savedUrl = (conn.settings as { baseUrl?: string }).baseUrl;
      if (savedUrl && savedUrl === settings.baseUrl) credentials = { ...conn.credentials, ...credentials };
    }
    try {
      const { data, deviceId } = await this.generic.fetchSample({ connection: { id: 'teste' } as ProviderConnection, credentials, settings });
      if (JSON.stringify(data).length > 2_000_000) throw new Error('A resposta é grande demais para o teste. Reduza o período da consulta');
      return { sample: data, deviceId: deviceId ?? null, ...suggestMapping(data) };
    } catch (err) {
      throw new BadGatewayException(err instanceof Error ? err.message : String(err));
    }
  }

  /** Mostra o que o mapeamento faz com um exemplo, sem gravar nada. Sem `map`, só sugere. */
  @Post('preview')
  @HttpCode(200)
  async preview(@Body() dto: ConnectorPreviewDto) {
    if (dto.sample === undefined || dto.sample === null) throw new BadRequestException('Envie um exemplo dos dados');
    const suggestion = suggestMapping(dto.sample);
    if (!dto.map) return { ...suggestion, result: null };
    const settings = await this.settings({ generic: { map: dto.map, timezone: dto.timezone } });
    const list = String(dto.map.list ?? '');
    const r = this.generic.convert({ settings }, dto.sample, { topic: dto.topic, deviceId: dto.deviceId });
    return {
      map: suggestion.map,
      lists: suggestion.lists,
      fields: listFields(expandRecords(dto.sample, list)),
      result: {
        records: r.records,
        readings: r.readings.length,
        devices: r.devices.length,
        alarms: r.alarms.map(({ raw: _raw, ...a }) => a).slice(0, 20),
        warnings: r.warnings,
        items: r.readings.slice(0, 20).map(({ raw: _raw, ...x }) => ({ ...x, name: r.devices.find((d) => d.externalId === x.externalDeviceId)?.name ?? null })),
      },
    };
  }

  /** Última mensagem recebida por webhook ou MQTT nesta conexão. */
  @Get(':id/last-message')
  async lastMessage(@Param('id', ParseUUIDPipe) id: string) {
    await this.providers.findOne(id);
    return { message: this.inbox.last(id) };
  }

  /** Importa linhas de uma planilha com o mapeamento informado (ou o da conexão). */
  @Post(':id/rows')
  @HttpCode(200)
  @Audit('Importou uma planilha de leituras', { entity: 'connection', detail: (_req, r) => `${(r as { inserted: number }).inserted} leituras novas` })
  async rows(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ConnectorRowsDto) {
    const conn = await this.providers.findOne(id);
    if (conn.providerCode !== GENERIC_CODE) throw new BadRequestException('Esta conexão não usa o conector configurável');
    const timezone = (conn.settings as { generic?: { timezone?: string } }).generic?.timezone;
    const settings = dto.map ? await this.settings({ generic: { map: dto.map, timezone } }) : conn.settings;
    const r = this.generic.convert({ settings }, dto.rows);
    await this.devices.upsertFromProvider(id, r.devices);
    const inserted = await this.ingestion.ingest(id, r.readings);
    const alarms = await this.alarms.ingest(id, r.alarms, { oncePerOccurrence: true });
    if (r.readings.length) await this.providers.markSync(id, { lastSyncAt: new Date() });
    return { rows: dto.rows.length, readings: r.readings.length, inserted, devices: r.devices.length, alarms, warnings: r.warnings };
  }

  private async settings(input: Record<string, unknown>) {
    try {
      return await this.generic.prepareSettings(input);
    } catch (err) {
      throw new BadRequestException(err instanceof Error ? err.message : String(err));
    }
  }
}
