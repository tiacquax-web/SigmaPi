import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { clientIp } from '../../common/utils/client-ip.js';
import { CondoScoped, MinRole, UnitScoped, UserRole } from '../auth/roles.js';
import type { Actor } from '../condominiums/condominiums.service.js';
import { AcceptInviteDto, CycleQueryDto, EndResidentDto, GoalDto, InviteAllDto, InviteResidentDto, InviteTokenDto, SendInviteDto } from './dto/resident.dto.js';
import { PortalActor, PortalService } from './portal.service.js';
import { ResidentsService } from './residents.service.js';

type Authed<T> = Request & { user: T };
const hostOf = (req: Request) => String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();

/** Quem mora em cada unidade. Administrador e operador, inclusive os restritos aos próprios condomínios. */
@ApiTags('Gestão: Moradores')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@CondoScoped()
@MinRole(UserRole.OPERATOR)
@Controller('admin/residents')
export class ResidentsController {
  constructor(private readonly svc: ResidentsService) {}

  @Get('condominiums/:id')
  list(@Param('id', ParseUUIDPipe) id: string, @Req() req: Authed<Actor>) {
    return this.svc.list(id, req.user);
  }

  @Post('condominiums/:id/invite-all')
  inviteAll(@Param('id', ParseUUIDPipe) id: string, @Body() dto: InviteAllDto, @Req() req: Authed<Actor>) {
    return this.svc.inviteAll(id, dto, hostOf(req), req.user);
  }

  @Post('units/:id/invite')
  invite(@Param('id', ParseUUIDPipe) id: string, @Body() dto: InviteResidentDto, @Req() req: Authed<Actor>) {
    return this.svc.invite(id, dto, hostOf(req), req.user);
  }

  @Post(':id/link')
  link(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SendInviteDto, @Req() req: Authed<Actor>) {
    return this.svc.renew(id, hostOf(req), !!dto.send, req.user);
  }

  @Post(':id/end')
  end(@Param('id', ParseUUIDPipe) id: string, @Body() dto: EndResidentDto, @Req() req: Authed<Actor>) {
    return this.svc.end(id, dto.lastDay, req.user);
  }
}

/** Convite do morador: sem login, só com o código. */
@ApiTags('Público')
@Controller('public/convite')
export class ResidentInviteController {
  constructor(private readonly svc: ResidentsService) {}

  @Post('check')
  @HttpCode(200)
  check(@Body() dto: InviteTokenDto, @Req() req: Request) {
    return this.svc.check(dto.token, clientIp(req));
  }

  @Post('accept')
  @HttpCode(200)
  accept(@Body() dto: AcceptInviteDto, @Req() req: Request) {
    return this.svc.accept(dto, clientIp(req));
  }
}

/** Área do morador: `:id` é a moradia do próprio usuário (GET /morador), nunca o id da unidade. */
@ApiTags('Área do morador')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@UnitScoped()
@MinRole(UserRole.READER)
@Controller('morador')
export class PortalController {
  constructor(private readonly portal: PortalService) {}

  @Get()
  stays(@Req() req: Authed<PortalActor>) {
    return this.portal.stays(req.user);
  }

  @Get(':id/resumo')
  summary(@Param('id', ParseUUIDPipe) id: string, @Req() req: Authed<PortalActor>) {
    return this.portal.summary(id, req.user);
  }

  @Get(':id/ciclo')
  cycle(@Param('id', ParseUUIDPipe) id: string, @Query() q: CycleQueryDto, @Req() req: Authed<PortalActor>) {
    return this.portal.cycle(id, q.ciclo ?? 0, req.user);
  }

  @Get(':id/historico')
  history(@Param('id', ParseUUIDPipe) id: string, @Req() req: Authed<PortalActor>) {
    return this.portal.history(id, req.user);
  }

  @Put(':id/meta')
  goal(@Param('id', ParseUUIDPipe) id: string, @Body() dto: GoalDto, @Req() req: Authed<PortalActor>) {
    return this.portal.setGoal(id, dto.utility, dto.value, req.user);
  }

  @Get(':id/contas')
  bills(@Param('id', ParseUUIDPipe) id: string, @Req() req: Authed<PortalActor>) {
    return this.portal.billList(id, req.user);
  }

  @Get(':id/contas/:billId/filipeta.pdf')
  async slip(@Param('id', ParseUUIDPipe) id: string, @Param('billId', ParseUUIDPipe) billId: string, @Req() req: Authed<PortalActor>, @Res() res: Response) {
    const f = await this.portal.slip(id, billId, req.user);
    res.setHeader('Content-Type', f.contentType);
    res.setHeader('Content-Disposition', `attachment; filename="${f.name}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(f.content);
  }

  @Get(':id/leituras')
  readings(@Param('id', ParseUUIDPipe) id: string, @Req() req: Authed<PortalActor>) {
    return this.portal.readings(id, req.user);
  }

  @Get(':id/leituras/:readingId/foto')
  async photo(@Param('id', ParseUUIDPipe) id: string, @Param('readingId', ParseUUIDPipe) readingId: string, @Req() req: Authed<PortalActor>, @Res() res: Response) {
    const p = await this.portal.photo(id, readingId, req.user);
    res.setHeader('Content-Type', p.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    // Sem cache: depois da mudança a foto não pode continuar abrindo por outro usuário do aparelho.
    res.setHeader('Cache-Control', 'no-store');
    res.send(p.bytes);
  }
}
