import { Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { Audit } from '../audit/audit.decorator.js';
import { CondoScoped } from '../auth/roles.js';
import { BillingDocumentsService, FileOut } from './billing-documents.service.js';
import { Actor, BillingService } from './billing.service.js';
import { AdjustmentDto, CloseCycleDto, CreateCycleDto, OverrideDto, ReasonDto, SaveConfigDto, SaveTariffDto, SaveUnitSettingsDto, SendManagersDto, SendSlipsDto, TemplateDto, UpdateCycleDto } from './dto/billing.dto.js';
import type { BillingUtility } from './entities/billing.entities.js';

type Req = { user?: Actor };
type CycleResult = { condominium?: { id: string; name: string }; reference?: string } | undefined;

/** Ação em um fechamento, com o condomínio e a referência no histórico de alterações. */
const CycleAudit = (label: string) =>
  Audit(label, {
    entity: 'billing_cycle',
    condominiumOf: (r) => (r as CycleResult)?.condominium?.id,
    detail: (_req, r) => {
      const c = r as CycleResult;
      return c?.condominium && c.reference ? `${c.condominium.name}, ${c.reference.split('-').reverse().join('/')}` : null;
    },
  });

export function sendFile(res: Response, f: FileOut) {
  res.setHeader('Content-Type', f.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(f.content);
}

/** Cobrança individual: tarifas, regras, fechamento do ciclo, filipetas, planilha e envios. */
@ApiTags('Gestão: Cobrança individual')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@Controller('admin')
export class BillingController {
  constructor(
    private readonly svc: BillingService,
    private readonly docs: BillingDocumentsService,
  ) {}

  // ---- tarifas e modelo da empresa
  @Get('billing/tariffs')
  tariffs(@Query('condominiumId', new ParseUUIDPipe({ optional: true })) condominiumId?: string) {
    return this.svc.listTariffs(condominiumId);
  }

  @Post('billing/tariffs')
  createTariff(@Body() dto: SaveTariffDto) {
    return this.svc.saveTariff(null, dto);
  }

  @Put('billing/tariffs/:id')
  updateTariff(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveTariffDto) {
    return this.svc.saveTariff(id, dto);
  }

  @Delete('billing/tariffs/:id')
  removeTariff(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.removeTariff(id);
  }

  @Get('billing/template')
  companyTemplate() {
    return this.svc.template();
  }

  @Put('billing/template')
  saveCompanyTemplate(@Body() dto: TemplateDto) {
    return this.svc.saveTemplate(null, dto);
  }

  @Get('billing/export-formats')
  exportFormats() {
    return this.svc.exportFormats();
  }

  // ---- regras do condomínio
  @Get('condominiums/:id/billing/setup')
  setup(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.setup(id);
  }

  @Put('condominiums/:id/billing/config/:utility')
  saveConfig(@Param('id', ParseUUIDPipe) id: string, @Param('utility') utility: BillingUtility, @Body() dto: SaveConfigDto) {
    return this.svc.saveConfig(id, utility, dto);
  }

  @Put('condominiums/:id/billing/units')
  saveUnits(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveUnitSettingsDto) {
    return this.svc.saveUnitSettings(id, dto);
  }

  @Get('condominiums/:id/billing/template')
  template(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.template(id);
  }

  @Put('condominiums/:id/billing/template')
  saveTemplate(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TemplateDto) {
    return this.svc.saveTemplate(id, dto);
  }

  @Delete('condominiums/:id/billing/template')
  resetTemplate(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.resetTemplate(id);
  }

  /** PDF de exemplo com o modelo enviado, sem salvar. */
  @Post('condominiums/:id/billing/template/preview')
  @HttpCode(200)
  async preview(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TemplateDto, @Res() res: Response) {
    sendFile(res, await this.docs.preview(id, dto));
  }

  /** Primeiras linhas do arquivo da administradora com o modelo enviado, sem salvar. */
  @Post('condominiums/:id/billing/template/preview-export')
  @HttpCode(200)
  previewExport(@Param('id', ParseUUIDPipe) id: string, @Body() dto: TemplateDto) {
    return this.docs.previewExport(id, dto);
  }

  // ---- ciclos
  @CondoScoped()
  @Get('condominiums/:id/billing/cycles')
  list(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req) {
    return this.svc.list(id, req.user);
  }

  @CycleAudit('Criou o fechamento da cobrança')
  @Post('condominiums/:id/billing/cycles')
  create(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CreateCycleDto, @Req() req: Req) {
    return this.svc.create(id, dto, req.user);
  }

  @CondoScoped()
  @Get('billing/cycles/:id')
  async get(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req) {
    return { ...(await this.svc.detail(id, req.user)), sending: this.docs.isSending(id) };
  }

  @CycleAudit('Alterou a conta ou o período da cobrança')
  @Patch('billing/cycles/:id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateCycleDto, @Req() req: Req) {
    return this.svc.update(id, dto, req.user);
  }

  @CycleAudit('Excluiu um fechamento da cobrança')
  @Delete('billing/cycles/:id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.remove(id);
  }

  @Post('billing/cycles/:id/recalculate')
  recalculate(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.refresh(id);
  }

  @CycleAudit('Mudou o consumo de uma unidade na cobrança')
  @Post('billing/cycles/:id/lines/:lineId/consumption')
  override(@Param('id', ParseUUIDPipe) id: string, @Param('lineId', ParseUUIDPipe) lineId: string, @Body() dto: OverrideDto, @Req() req: Req) {
    return this.svc.setOverride(id, lineId, dto, req.user);
  }

  @CycleAudit('Ajustou o valor de uma unidade na cobrança')
  @Post('billing/cycles/:id/lines/:lineId/adjustment')
  adjustment(@Param('id', ParseUUIDPipe) id: string, @Param('lineId', ParseUUIDPipe) lineId: string, @Body() dto: AdjustmentDto, @Req() req: Req) {
    return this.svc.setAdjustment(id, lineId, dto, req.user);
  }

  /** Autoriza a média para todas as unidades sem leitura que têm histórico. */
  @CycleAudit('Autorizou a cobrança pela média')
  @Post('billing/cycles/:id/use-average')
  average(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @Req() req: Req) {
    return this.svc.averageAll(id, dto.reason, req.user);
  }

  @CycleAudit('Fechou a cobrança')
  @Post('billing/cycles/:id/close')
  close(@Param('id', ParseUUIDPipe) id: string, @Body() dto: CloseCycleDto, @Req() req: Req) {
    return this.svc.close(id, dto.expectedTotal, req.user);
  }

  @CycleAudit('Reabriu a cobrança')
  @Post('billing/cycles/:id/reopen')
  reopen(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReasonDto, @Req() req: Req) {
    return this.svc.reopen(id, dto.reason, req.user);
  }

  // ---- documentos e envios
  @CondoScoped()
  @Get('billing/cycles/:id/planilha.xlsx')
  async xlsx(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req, @Res() res: Response) {
    sendFile(res, await this.docs.spreadsheet(id, req.user));
  }

  @CondoScoped()
  @Get('billing/cycles/:id/filipetas.pdf')
  async slips(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req, @Res() res: Response) {
    sendFile(res, await this.docs.slips(id, req.user));
  }

  @CondoScoped()
  @Get('billing/cycles/:id/lines/:lineId/filipeta.pdf')
  async slip(@Param('id', ParseUUIDPipe) id: string, @Param('lineId', ParseUUIDPipe) lineId: string, @Req() req: Req, @Res() res: Response) {
    sendFile(res, await this.docs.slip(id, lineId, req.user));
  }

  @CondoScoped()
  @Get('billing/cycles/:id/administradora')
  async exportFile(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req, @Res() res: Response) {
    sendFile(res, await this.docs.exportFile(id, req.user));
  }

  @CycleAudit('Enviou filipetas por e-mail')
  @Post('billing/cycles/:id/send-slips')
  sendSlips(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendSlipsDto, @Req() req: Req) {
    return this.docs.sendSlips(id, dto, req.user);
  }

  @CycleAudit('Enviou a cobrança aos responsáveis')
  @Post('billing/cycles/:id/send-managers')
  sendManagers(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendManagersDto, @Req() req: Req) {
    return this.docs.sendToManagers(id, dto.contactIds, req.user);
  }
}
