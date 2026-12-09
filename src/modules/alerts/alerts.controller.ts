import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { AlertsService } from './alerts.service.js';
import { AcknowledgeAlertDto, AlertQueryDto, CreateAlertRuleDto, UpdateAlertRuleDto } from './dto/alert.dto.js';

@ApiTags('Gestão: Alertas')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin')
export class AlertsController {
  constructor(private readonly alerts: AlertsService) {}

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

  @Post('alerts/:id/acknowledge')
  ack(@Param('id', ParseUUIDPipe) id: string, @Body() dto: AcknowledgeAlertDto) {
    return this.alerts.acknowledge(id, dto);
  }

  @Post('alerts/:id/resolve')
  resolve(@Param('id', ParseUUIDPipe) id: string) {
    return this.alerts.resolve(id);
  }
}
