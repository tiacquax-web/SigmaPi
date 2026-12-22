import { Controller, Get, Param, ParseUUIDPipe, Query, Res, UseGuards } from '@nestjs/common';
import { ApiPropertyOptional, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';
import type { Response } from 'express';
import { RequireScopes } from '../../common/decorators/scopes.decorator.js';
import { ApiScope } from '../../common/enums.js';
import { ApiKeyGuard } from '../api-keys/api-key.guard.js';
import { BrandingService } from '../branding/branding.service.js';
import { CondominiumsService } from '../condominiums/condominiums.service.js';
import { Condominium } from '../condominiums/entities/condominium.entity.js';
import { Unit, unitLabel } from '../condominiums/entities/unit.entity.js';
import { consumptionDocument } from '../condominiums/consumption-document.js';
import { DocumentsService } from '../branding/documents/documents.service.js';
import { consumptionCsvRows } from '../condominiums/period-consumption.js';
import { Meter } from '../meters/entities/meter.entity.js';
import { toCsv } from '../reports/csv.js';
import { ReservoirsService } from '../reservoirs/reservoirs.service.js';
import { PublicPeriodDto, PublicReportPeriodDto, resolvePublicPeriod } from './public-period.js';

class ExternalCodeQueryDto {
  @ApiPropertyOptional({ description: 'Código do cadastro no seu sistema (externalCode)' })
  @IsOptional()
  @IsString()
  externalCode?: string;
}

const condoView = (c: Condominium) => ({
  id: c.id,
  name: c.name,
  externalCode: c.externalCode,
  document: c.document,
  address: c.address,
  city: c.city,
  billingDay: c.billingDay,
  active: c.active,
});

const meterView = (m: Meter) => ({
  id: m.id,
  code: m.code,
  name: m.name,
  utility: m.utility,
  unit: m.unit,
  deviceId: m.deviceId,
  mainMeter: !!m.settings?.mainMeter,
  active: m.active,
});

const unitView = (u: Unit & { meters: Meter[] }) => ({
  id: u.id,
  condominiumId: u.condominiumId,
  label: unitLabel(u),
  block: u.block,
  number: u.number,
  externalCode: u.externalCode,
  responsibleName: u.responsibleName,
  email: u.email,
  phone: u.phone,
  meters: u.meters.map(meterView),
});

/**
 * Condomínios, unidades e consumo para os outros sistemas. O escopo `condominiums:read` é separado
 * porque traz nome e contato dos responsáveis; o consumo exige também `reports:read`.
 */
@ApiTags('API pública v1: condomínios')
@ApiSecurity('api-key')
@UseGuards(ApiKeyGuard)
@RequireScopes(ApiScope.READ_CONDOMINIUMS)
@Controller('v1')
export class PublicCondominiumsController {
  constructor(
    private readonly documents: DocumentsService,
    private readonly condos: CondominiumsService,
    private readonly reservoirs: ReservoirsService,
    private readonly branding: BrandingService,
  ) {}

  @Get('condominiums')
  async list(@Query() q: ExternalCodeQueryDto) {
    const list = await this.condos.list();
    return list
      .filter((c) => q.externalCode === undefined || c.externalCode === q.externalCode)
      .map((c) => ({ ...condoView(c), unitCount: c.unitCount, meterCount: c.meterCount, reservoirCount: c.reservoirCount, openAlerts: c.openAlerts }));
  }

  @Get('condominiums/:id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    return condoView(await this.condos.get(id));
  }

  /** Marca e dados do condomínio já completados com os da empresa (logo, cores, contatos). */
  @Get('condominiums/:id/branding')
  brand(@Param('id', ParseUUIDPipe) id: string) {
    return this.branding.forCondominium(id);
  }

  /** Unidades do condomínio com os medidores de cada uma. */
  @Get('condominiums/:id/units')
  async units(@Param('id', ParseUUIDPipe) id: string, @Query() q: ExternalCodeQueryDto) {
    const list = await this.condos.listUnits(id);
    return list.filter((u) => q.externalCode === undefined || u.externalCode === q.externalCode).map(unitView);
  }

  @Get('condominiums/:id/reservoirs')
  async condoReservoirs(@Param('id', ParseUUIDPipe) id: string) {
    await this.condos.get(id);
    return this.reservoirs.listWithState(undefined, id);
  }

  /**
   * Leitura inicial, final e consumo de cada unidade no período (JSON, CSV, ou Excel e PDF com a marca). Trocas de medidor
   * no período vêm em `trocas` e já estão somadas no consumo.
   */
  @Get('condominiums/:id/consumption')
  @RequireScopes(ApiScope.READ_CONDOMINIUMS, ApiScope.READ_REPORTS)
  async consumption(@Param('id', ParseUUIDPipe) id: string, @Query() q: PublicReportPeriodDto, @Res() res: Response) {
    const { from, to } = resolvePublicPeriod(q);
    const report = await this.condos.condoConsumption(id, undefined, from, to);
    if (q.format === 'xlsx' || q.format === 'pdf') return this.documents.send(res, q.format, `consumo-${report.condominium.name}`, consumptionDocument(report), id);
    if (q.format !== 'csv') return res.json(report);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="consumo-${report.condominium.name.replace(/[^\w-]+/g, '-')}.csv"`);
    return res.send(toCsv(consumptionCsvRows(report.rows)));
  }

  @Get('units/:id')
  async unit(@Param('id', ParseUUIDPipe) id: string) {
    return unitView(await this.condos.getUnit(id));
  }

  /** Consumo da unidade no período, com a série (por hora, dia ou semana, conforme o tamanho). */
  @Get('units/:id/consumption')
  @RequireScopes(ApiScope.READ_CONDOMINIUMS, ApiScope.READ_REPORTS)
  unitConsumption(@Param('id', ParseUUIDPipe) id: string, @Query() q: PublicPeriodDto) {
    const { from, to } = resolvePublicPeriod(q);
    return this.condos.unitConsumption(id, undefined, from, to);
  }
}
