import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { DocumentsService } from '../branding/documents/documents.service.js';
import { toCsv } from '../reports/csv.js';
import { CondoScoped, MinRole, UserRole } from '../auth/roles.js';
import { ReservoirsService } from '../reservoirs/reservoirs.service.js';
import { Actor, CondominiumsService } from './condominiums.service.js';
import { consumptionDocument } from './consumption-document.js';
import { MeterAssignDto } from './dto/meter-assign.dto.js';
import { consumptionCsvRows } from './period-consumption.js';
import { MeterAssignService } from './meter-assign.service.js';
import {
  CreateCondominiumDto,
  CreateContactDto,
  CreateUnitDto,
  ManualReadingsDto,
  MetersUtilityDto,
  PeriodDto,
  UpdateCondominiumDto,
  UpdateContactDto,
  UpdateUnitDto,
} from './dto/condominium.dto.js';
import { Audit } from '../audit/audit.decorator.js';

type Req = { user?: Actor & { name?: string } };

@ApiTags('Gestão: Condomínios e unidades')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@Controller('admin')
export class CondominiumsController {
  constructor(
    private readonly svc: CondominiumsService,
    private readonly reservoirsSvc: ReservoirsService,
    private readonly assignSvc: MeterAssignService,
    private readonly documents: DocumentsService,
  ) {}

  /**
   * Cadastra e associa medidores em lote (dispositivos de uma integração ou linhas de planilha):
   * cria o medidor que faltar, liga ao dispositivo e põe na unidade do condomínio, criando
   * condomínio e unidade quando não existem. Com dryRun só mostra o que seria feito.
   */
  @Post('meters/assign')
  assignMeters(@Body() dto: MeterAssignDto) {
    return this.assignSvc.assign(dto);
  }

  @CondoScoped()
  @Get('condominiums')
  list(@Req() req: Req) {
    return this.svc.list(req.user);
  }

  @Post('condominiums')
  create(@Body() dto: CreateCondominiumDto) {
    return this.svc.create(dto);
  }

  /** Cria condomínios e unidades a partir do grupo e da unidade consumidora dos medidores. */
  @Post('condominiums/import-from-meters')
  importFromMeters() {
    return this.svc.importFromMeters();
  }

  @CondoScoped()
  @Get('condominiums/:id')
  get(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req) {
    return this.svc.get(id, req.user);
  }

  @Patch('condominiums/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCondominiumDto) {
    return this.svc.update(id, dto);
  }

  @Delete('condominiums/:id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(id);
  }

  @CondoScoped()
  @Get('condominiums/:id/contacts')
  contacts(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req) {
    return this.svc.listContacts(id, req.user);
  }

  @Post('condominiums/:id/contacts')
  addContact(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateContactDto) {
    return this.svc.addContact(id, dto);
  }

  @Patch('condominiums/:id/contacts/:contactId')
  updateContact(@Param('id', ParseUUIDPipe) id: string, @Param('contactId', ParseUUIDPipe) contactId: string, @Body() dto: UpdateContactDto) {
    return this.svc.updateContact(id, contactId, dto);
  }

  @Delete('condominiums/:id/contacts/:contactId')
  removeContact(@Param('id', ParseUUIDPipe) id: string, @Param('contactId', ParseUUIDPipe) contactId: string) {
    return this.svc.removeContact(id, contactId);
  }

  @CondoScoped()
  @Get('condominiums/:id/alerts')
  alerts(@Param('id', ParseUUIDPipe) id: string, @Query('status') status: string | undefined, @Req() req: Req) {
    return this.svc.alerts(id, req.user, status);
  }

  /** Reservatórios do condomínio, com nível e faixa atuais (também para o acesso restrito ao condomínio). */
  @CondoScoped()
  @Get('condominiums/:id/reservoirs')
  async reservoirs(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req) {
    await this.svc.get(id, req.user);
    return this.reservoirsSvc.listWithState(undefined, id);
  }

  @CondoScoped()
  @Get('condominiums/:id/units')
  units(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req) {
    return this.svc.listUnits(id, req.user);
  }

  @Post('condominiums/:id/units')
  createUnit(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateUnitDto) {
    return this.svc.createUnit(id, dto);
  }

  /**
   * Leituras informadas à mão pela administração (manual ou por planilha), para completar o
   * histórico enquanto as integrações começam. Só administrador da empresa: síndicos e usuários
   * restritos a um condomínio não têm acesso.
   */
  /** Troca o tipo de medição (água, gás, energia) de todos os medidores do condomínio. */
  @Post('condominiums/:id/meters/utility')
  metersUtility(@Param('id', ParseUUIDPipe) id: string, @Body() dto: MetersUtilityDto, @Req() req: Req) {
    return this.svc.setMetersUtility(id, req.user, dto.utility);
  }

  @MinRole(UserRole.ADMIN)
  @Audit('Informou leituras à mão', { entity: 'condominium', condominium: true, detail: (req) => `${(req.body?.readings as unknown[]).length} leituras` })
  @Post('condominiums/:id/manual-readings')
  manualReadings(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ManualReadingsDto, @Req() req: Req) {
    return this.svc.setManualReadings(id, req.user, dto.readings);
  }

  /** Leitura inicial, final e consumo de cada unidade no período (JSON, ou CSV, Excel e PDF com a marca do condomínio). */
  @CondoScoped()
  @Get('condominiums/:id/consumption')
  async consumption(@Param('id', ParseUUIDPipe) id: string, @Query() q: PeriodDto, @Req() req: Req, @Res() res: Response) {
    const report = await this.svc.condoConsumption(id, req.user, q.from, q.to);
    if (q.format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="consumo-${report.condominium.name.replace(/[^\w-]+/g, '-')}.csv"`);
      res.send(toCsv(consumptionCsvRows(report.rows)));
      return;
    }
    if (q.format === 'xlsx' || q.format === 'pdf') return this.documents.send(res, q.format, `consumo-${report.condominium.name}`, consumptionDocument(report), id);
    res.json(report);
  }

  @CondoScoped()
  @Get('units/:unitId')
  unit(@Param('unitId', ParseUUIDPipe) unitId: string, @Req() req: Req) {
    return this.svc.getUnit(unitId, req.user);
  }

  @Patch('units/:unitId')
  updateUnit(@Param('unitId', ParseUUIDPipe) unitId: string, @Body() dto: UpdateUnitDto) {
    return this.svc.updateUnit(unitId, dto);
  }

  @Delete('units/:unitId')
  removeUnit(@Param('unitId', ParseUUIDPipe) unitId: string) {
    return this.svc.removeUnit(unitId);
  }

  /** Consumo da unidade em qualquer período: leituras inicial e final, consumo e série. */
  @CondoScoped()
  @Get('units/:unitId/consumption')
  unitConsumption(@Param('unitId', ParseUUIDPipe) unitId: string, @Query() q: PeriodDto, @Req() req: Req) {
    return this.svc.unitConsumption(unitId, req.user, q.from, q.to);
  }
}
