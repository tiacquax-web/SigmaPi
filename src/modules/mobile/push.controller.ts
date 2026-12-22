import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Param, ParseUUIDPipe, Post, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { runWithTenant } from '../../common/tenancy/tenant-context.js';
import { CondoScoped, MinRole, UserRole } from '../auth/roles.js';
import { PushEndpointDto, SubscribePushDto } from './push.dto.js';
import { PushService } from './push.service.js';

type AuthedRequest = { user: { id: string | null; homeTenantId: string } };

/** Avisos no celular ou computador do próprio usuário, com o painel fechado. */
@ApiTags('Avisos no aparelho')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@MinRole(UserRole.VIEWER)
@CondoScoped()
@Controller('push')
export class PushController {
  constructor(private readonly push: PushService) {}

  /** Sempre na empresa do usuário, mesmo quando a plataforma está dentro de um cliente. */
  private mine<T>(req: AuthedRequest, fn: (userId: string) => Promise<T>): Promise<T> {
    const { id, homeTenantId } = req.user;
    if (!id) throw new BadRequestException('Entre com um usuário do painel para usar os avisos no aparelho');
    return runWithTenant(homeTenantId, () => fn(id));
  }

  @Get('key')
  async key() {
    return { publicKey: await this.push.publicKey() };
  }

  @Get('devices')
  devices(@Req() req: AuthedRequest) {
    return this.mine(req, (u) => this.push.list(u));
  }

  @Delete('devices/:id')
  removeDevice(@Param('id', ParseUUIDPipe) id: string, @Req() req: AuthedRequest) {
    return this.mine(req, (u) => this.push.removeDevice(u, id));
  }

  /** Situação deste aparelho (vazio = avisos desligados nele). */
  @Post('device')
  @HttpCode(200)
  async device(@Body() dto: PushEndpointDto, @Req() req: AuthedRequest, @Res() res: Response) {
    res.json(await this.mine(req, (u) => this.push.find(u, dto.endpoint)));
  }

  /** Liga os avisos neste aparelho ou muda as preferências dele. */
  @Post('subscribe')
  subscribe(@Body() dto: SubscribePushDto, @Req() req: AuthedRequest) {
    return this.mine(req, (u) => this.push.subscribe(u, dto));
  }

  @Post('unsubscribe')
  unsubscribe(@Body() dto: PushEndpointDto, @Req() req: AuthedRequest) {
    return this.mine(req, (u) => this.push.unsubscribe(u, dto.endpoint));
  }

  @Post('test')
  test(@Body() dto: PushEndpointDto, @Req() req: AuthedRequest) {
    return this.mine(req, (u) => this.push.test(u, dto.endpoint));
  }
}
