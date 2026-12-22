import { Controller, Get, Param, ParseUUIDPipe, Query, Res, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequireScopes } from '../../common/decorators/scopes.decorator.js';
import { ApiScope } from '../../common/enums.js';
import { ApiKeyGuard } from '../api-keys/api-key.guard.js';
import { BillingDocumentsService } from './billing-documents.service.js';
import { sendFile } from './billing.controller.js';
import { BillingService } from './billing.service.js';

/** Fechamentos da cobrança individual para os outros sistemas (só os fechados). */
@ApiTags('API pública v1')
@ApiSecurity('api-key')
@UseGuards(ApiKeyGuard)
@RequireScopes(ApiScope.READ_REPORTS)
@Controller('v1/billing/cycles')
export class BillingApiController {
  constructor(
    private readonly svc: BillingService,
    private readonly docs: BillingDocumentsService,
  ) {}

  @Get()
  list(@Query('condominiumId', new ParseUUIDPipe({ optional: true })) condominiumId?: string) {
    return this.svc.closedCycles(condominiumId);
  }

  @Get(':id')
  async get(@Param('id', ParseUUIDPipe) id: string) {
    await this.svc.closedOnly(id);
    return this.svc.publicCycle(await this.svc.detail(id));
  }

  /** Arquivo de importação da administradora, no formato configurado para o condomínio. */
  @Get(':id/administradora')
  async exportFile(@Param('id', ParseUUIDPipe) id: string, @Res() res: Response) {
    await this.svc.closedOnly(id);
    sendFile(res, await this.docs.exportFile(id));
  }

  @Get(':id/units/:lineId/filipeta.pdf')
  async slip(@Param('id', ParseUUIDPipe) id: string, @Param('lineId', ParseUUIDPipe) lineId: string, @Res() res: Response) {
    await this.svc.closedOnly(id);
    sendFile(res, await this.docs.slip(id, lineId));
  }
}
