import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { CondoScoped } from '../auth/roles.js';
import { Actor, CondominiumsService } from '../condominiums/condominiums.service.js';
import { LogQueryDto, SendReportDto, TestEmailDto } from './dto/notifications.dto.js';
import { NotificationLogService } from './log/notification-log.service.js';
import { NotificationsService } from './notifications.service.js';
import { Audit } from '../audit/audit.decorator.js';

type Req = { user?: Actor };

@ApiTags('Gestão: Avisos e relatórios')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@Controller('admin')
export class NotificationsController {
  constructor(
    private readonly svc: NotificationsService,
    private readonly log: NotificationLogService,
    private readonly condos: CondominiumsService,
  ) {}

  /** Se o servidor de e-mail está configurado e quando sai o resumo diário. */
  @Get('notifications/status')
  async status() {
    return { emailConfigured: await this.svc.emailReady(), digestCron: this.svc.digestCron };
  }

  @Post('notifications/test-email')
  testEmail(@Body() dto: TestEmailDto) {
    return this.svc.testEmail(dto.to);
  }

  /** Histórico de tudo o que foi enviado (todos os condomínios). */
  @Get('notifications')
  all(@Query() q: LogQueryDto) {
    return this.log.list(undefined, q.limit);
  }

  @CondoScoped()
  @Get('condominiums/:id/notifications')
  async history(@Param('id', ParseUUIDPipe) id: string, @Query() q: LogQueryDto, @Req() req: Req) {
    this.condos.assertAccess(req.user, id);
    return this.log.list(id, q.limit);
  }

  /** Prévia do resumo diário (o mesmo conteúdo do e-mail e do webhook condominium.digest). */
  @CondoScoped()
  @Get('condominiums/:id/digest')
  async digest(@Param('id', ParseUUIDPipe) id: string, @Req() req: Req) {
    this.condos.assertAccess(req.user, id);
    return this.svc.buildDigest(id);
  }

  @Audit('Enviou o resumo do dia', { entity: 'condominium', condominium: true })
  @Post('condominiums/:id/digest/send')
  sendDigest(@Param('id', ParseUUIDPipe) id: string) {
    return this.svc.sendDigest(id);
  }

  /** Envia o relatório de consumo por unidade (com CSV) aos responsáveis e ao seu sistema. */
  @Audit('Enviou o relatório de consumo', { entity: 'condominium', condominium: true })
  @Post('condominiums/:id/consumption/send')
  sendReport(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendReportDto) {
    return this.svc.sendConsumptionReport(id, dto.from, dto.to);
  }
}
