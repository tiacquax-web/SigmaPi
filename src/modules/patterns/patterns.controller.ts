import { Controller, Get, Param, ParseUUIDPipe, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { CondoScoped } from '../auth/roles.js';
import type { Actor } from '../condominiums/condominiums.service.js';
import { PatternsService } from './patterns.service.js';

@ApiTags('Padrões de consumo')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin/patterns')
export class PatternsController {
  constructor(private readonly patterns: PatternsService) {}

  /** Padrão aprendido do dispositivo, a avaliação mais recente e o consumo das últimas horas. */
  @CondoScoped()
  @Get('devices/:deviceId')
  device(@Param('deviceId', ParseUUIDPipe) deviceId: string, @Req() req: { user?: Actor }) {
    return this.patterns.forDevice(deviceId, req.user);
  }

  /** Reaprende agora (todos os dispositivos da empresa ou só um) e reavalia. */
  @Post('learn')
  async learn(@Query('deviceId') deviceId?: string) {
    const devices = await this.patterns.learnTenant(deviceId ? [deviceId] : undefined);
    await this.patterns.evaluateTenant();
    return { devices };
  }
}
