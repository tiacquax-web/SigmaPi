import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { CondoScoped, MinRole, UserRole } from '../auth/roles.js';
import { Actor, CondominiumsService } from '../condominiums/condominiums.service.js';
import { AlertsService } from './alerts.service.js';
import { AcknowledgeAlertDto, AlertQueryDto, CreateAlertRuleDto, UpdateAlertRuleDto } from './dto/alert.dto.js';
import { Audit } from '../audit/audit.decorator.js';

const alertText = (_req: unknown, a: unknown) => (a as { message?: string } | null)?.message;

@ApiTags('Gestão: Alertas')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin')
export class AlertsController {
  constructor(
    private readonly alerts: AlertsService,
    private readonly condos: CondominiumsService,
  ) {}

  /** Regras que valem para o condomínio: as específicas dele e as padrão (de todos). */
  @CondoScoped()
  @Get('condominiums/:id/alert-rules')
  async condoRules(@Param('id', ParseUUIDPipe) id: string, @Req() req: { user?: Actor }) {
    await this.condos.get(id, req.user);
    const [all, devices] = await Promise.all([this.alerts.listRules(), this.condos.deviceIds(id)]);
    const mine = new Set(devices);
    return { specific: all.filter((r) => r.condominiumId === id || (r.deviceId && mine.has(r.deviceId))), defaults: all.filter((r) => !r.condominiumId && !r.deviceId) };
  }

  @Get('alert-rules')
  listRules() {
    return this.alerts.listRules();
  }

  @Post('alert-rules')
  createRule(@Body() dto: CreateAlertRuleDto) {
    return this.alerts.createRule(dto);
  }

  @Patch('alert-rules/:id')
  updateRule(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateAlertRuleDto) {
    return this.alerts.updateRule(id, dto);
  }

  @Delete('alert-rules/:id')
  removeRule(@Param('id', ParseUUIDPipe) id: string) {
    return this.alerts.removeRule(id);
  }

  @Get('alerts')
  list(@Query() q: AlertQueryDto) {
    return this.alerts.list(q);
  }

  @Audit('Reconheceu um alerta', { entity: 'alert', detail: alertText })
  @Post('alerts/:id/acknowledge')
  @MinRole(UserRole.OPERATOR)
  ack(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AcknowledgeAlertDto,
    @Req() req: { user?: { name?: string } },
  ) {
    return this.alerts.acknowledge(id, { by: dto.by ?? req.user?.name });
  }

  @Audit('Resolveu um alerta', { entity: 'alert', detail: alertText })
  @Post('alerts/:id/resolve')
  @MinRole(UserRole.OPERATOR)
  resolve(@Param('id', ParseUUIDPipe) id: string) {
    return this.alerts.resolve(id);
  }
}
