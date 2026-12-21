import { BadRequestException, Controller, Get, Post, Query, UseGuards } from '@nestjs/common';
import { ApiQuery, ApiSecurity, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { MinRole, UserRole } from '../auth/roles.js';
import { LiveService } from './live.service.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidOrUndefined(v?: string): string | undefined {
  if (!v) return undefined;
  if (!UUID.test(v)) throw new BadRequestException('connectionId inválido');
  return v;
}

/** Painel "Ao vivo": leituras chegando agora, última de cada dispositivo e situação das integrações. */
@ApiTags('Gestão: Ao vivo')
@ApiSecurity('admin-key')
@UseGuards(AdminKeyGuard)
@Controller('admin/live')
export class LiveController {
  constructor(private readonly live: LiveService) {}

  @Get('feed')
  @ApiQuery({ name: 'limit', required: false, description: 'Até 500 (padrão 100)' })
  @ApiQuery({ name: 'since', required: false, description: 'Só leituras recebidas depois deste instante (ISO)' })
  @ApiQuery({ name: 'connectionId', required: false })
  @ApiQuery({ name: 'hours', required: false, description: 'Janela em horas (padrão 24)' })
  feed(@Query('limit') limit?: string, @Query('since') since?: string, @Query('connectionId') connectionId?: string, @Query('hours') hours?: string) {
    const sinceDate = since ? new Date(since) : undefined;
    if (sinceDate && Number.isNaN(sinceDate.getTime())) throw new BadRequestException('since inválido');
    return this.live.feed({
      limit: limit ? Number(limit) || undefined : undefined,
      hours: hours ? Number(hours) || undefined : undefined,
      since: sinceDate,
      connectionId: uuidOrUndefined(connectionId),
    });
  }

  @Get('sources')
  sources() {
    return this.live.sources();
  }

  @Get('latest')
  @ApiQuery({ name: 'connectionId', required: false })
  latest(@Query('connectionId') connectionId?: string) {
    return this.live.latest(uuidOrUndefined(connectionId));
  }

  /** Busca agora as leituras novas das integrações (API e Batch). */
  @Post('refresh')
  @MinRole(UserRole.OPERATOR)
  @ApiQuery({ name: 'connectionId', required: false })
  refresh(@Query('connectionId') connectionId?: string) {
    return this.live.refresh(uuidOrUndefined(connectionId));
  }
}
