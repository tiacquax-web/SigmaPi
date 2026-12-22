import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { SeriesQueryDto } from '../../common/dto/period-query.dto.js';
import { CurrentApiKey, ApiKeyContext } from '../../common/decorators/api-key-context.decorator.js';
import { RequireScopes } from '../../common/decorators/scopes.decorator.js';
import { ApiScope } from '../../common/enums.js';
import { AlertsService } from '../alerts/alerts.service.js';
import { AlertQueryDto } from '../alerts/dto/alert.dto.js';
import { ApiKeyGuard } from '../api-keys/api-key.guard.js';
import { DocumentsService } from '../branding/documents/documents.service.js';
import { DevicesService } from '../devices/devices.service.js';
import { DeviceQueryDto } from '../devices/dto/device.dto.js';
import { InsightsService } from '../insights/insights.service.js';
import { MeterReplacementsService } from '../meters/meter-replacements.service.js';
import { MetersService } from '../meters/meters.service.js';
import { ReadingsService } from '../readings/readings.service.js';
import { ReportQueryDto } from '../reports/dto/report.dto.js';
import { sendReport } from '../reports/reports.controller.js';
import { ReportsService } from '../reports/reports.service.js';
import { PatternsService } from '../patterns/patterns.service.js';
import { ReservoirsService } from '../reservoirs/reservoirs.service.js';
import { Audit } from '../audit/audit.decorator.js';

/**
 * API pública v1 para os outros sistemas consumirem os dados do SigmaPi.
 * Autenticação: cabeçalho `x-api-key: sk_sigmapi_...` (criada em /api/admin/api-keys).
 */
@ApiTags('API pública v1')
@ApiSecurity('api-key')
@UseGuards(ApiKeyGuard)
@Controller('v1')
export class PublicApiController {
  constructor(
    private readonly documents: DocumentsService,
    private readonly devices: DevicesService,
    private readonly meters: MetersService,
    private readonly replacements: MeterReplacementsService,
    private readonly reservoirs: ReservoirsService,
    private readonly readings: ReadingsService,
    private readonly alerts: AlertsService,
    private readonly reports: ReportsService,
    private readonly insights: InsightsService,
    private readonly patterns: PatternsService,
  ) {}

  @Get('me')
  me(@CurrentApiKey() key: ApiKeyContext) {
    return key;
  }

  @Get('devices')
  @RequireScopes(ApiScope.READ_DEVICES)
  listDevices(@Query() q: DeviceQueryDto) {
    return this.devices.findAll(q);
  }

  @Get('devices/:id')
  @RequireScopes(ApiScope.READ_DEVICES)
  getDevice(@Param('id', ParseUUIDPipe) id: string) {
    return this.devices.findOne(id);
  }

  @Get('meters')
  @RequireScopes(ApiScope.READ_DEVICES)
  listMeters(@Query('group') group?: string) {
    return this.meters.findAll(group);
  }

  @Get('meters/:id')
  @RequireScopes(ApiScope.READ_DEVICES)
  getMeter(@Param('id', ParseUUIDPipe) id: string) {
    return this.meters.withLatest(id);
  }

  /** Trocas de aparelho do medidor, com as leituras de retirada e de instalação. */
  @Get('meters/:id/replacements')
  @RequireScopes(ApiScope.READ_DEVICES)
  meterReplacements(@Param('id', ParseUUIDPipe) id: string) {
    return this.replacements.list(id);
  }

  @Get('reservoirs')
  @RequireScopes(ApiScope.READ_DEVICES)
  listReservoirs(@Query('group') group?: string) {
    return this.reservoirs.listWithState(group);
  }

  @Get('reservoirs/:id')
  @RequireScopes(ApiScope.READ_DEVICES)
  getReservoir(@Param('id', ParseUUIDPipe) id: string) {
    return this.reservoirs.withState(id);
  }

  @Get('devices/:id/readings/latest')
  @RequireScopes(ApiScope.READ_READINGS)
  latest(@Param('id', ParseUUIDPipe) id: string) {
    return this.readings.latest([id]);
  }

  @Get('devices/:id/readings')
  @RequireScopes(ApiScope.READ_READINGS)
  readingsList(@Param('id', ParseUUIDPipe) id: string, @Query() q: SeriesQueryDto) {
    const { from, to } = q.resolve();
    if (q.bucket && q.metric) return this.readings.series(id, q.metric, from, to, q.bucket);
    return this.readings.raw(id, from, to, q.metric);
  }

  @Get('alerts')
  @RequireScopes(ApiScope.READ_ALERTS)
  listAlerts(@Query() q: AlertQueryDto) {
    return this.alerts.list(q);
  }

  @Audit('Reconheceu um alerta', { entity: 'alert', detail: (_req, a) => (a as { message?: string } | null)?.message })
  @Post('alerts/:id/acknowledge')
  @RequireScopes(ApiScope.WRITE_ALERTS)
  ack(@Param('id', ParseUUIDPipe) id: string, @CurrentApiKey() key: ApiKeyContext, @Body() _body: unknown) {
    return this.alerts.acknowledge(id, { by: `api:${key.name}` });
  }

  @Get('reports/consumption')
  @RequireScopes(ApiScope.READ_REPORTS)
  async consumption(@Query() q: ReportQueryDto, @Res() res: Response) {
    return sendReport(this.documents, res, 'consumo', q, await this.reports.consumptionReport(q));
  }

  @Get('reports/reservoirs')
  @RequireScopes(ApiScope.READ_REPORTS)
  async reservoirsReport(@Query() q: ReportQueryDto, @Res() res: Response) {
    return sendReport(this.documents, res, 'reservatorios', q, await this.reports.reservoirReport(q));
  }

  @Get('insights/overview')
  @RequireScopes(ApiScope.READ_REPORTS)
  overview() {
    return this.insights.overview();
  }

  @Get('insights/leaks')
  @RequireScopes(ApiScope.READ_REPORTS)
  leaks() {
    return this.insights.leakSuspects();
  }

  /** Padrão de consumo aprendido do dispositivo (por hora, dia útil/fim de semana) e a avaliação mais recente. */
  @Get('devices/:id/pattern')
  @RequireScopes(ApiScope.READ_REPORTS)
  devicePattern(@Param('id', ParseUUIDPipe) id: string) {
    return this.patterns.forDevice(id);
  }

  @Get('insights/reservoir-forecast')
  @RequireScopes(ApiScope.READ_REPORTS)
  forecast() {
    return this.insights.reservoirForecast();
  }
}
