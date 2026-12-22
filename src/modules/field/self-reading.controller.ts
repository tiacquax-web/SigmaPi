import { Body, Controller, Delete, Get, Header, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { Audit } from '../audit/audit.decorator.js';
import { CondoScoped, MinRole, UserRole } from '../auth/roles.js';
import { OpenSelfReadingDto, SelfReadingDto } from './dto/field.dto.js';
import type { FieldActor } from './field.service.js';
import { SelfReadingService } from './self-reading.service.js';

type FieldRequest = { user: FieldActor };

@ApiTags('Gestão: Autoleitura')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@CondoScoped()
@MinRole(UserRole.OPERATOR)
@Controller('admin/field')
export class SelfReadingController {
  constructor(private readonly svc: SelfReadingService) {}

  /** Período atual e o link de cada unidade, com quem já enviou. */
  @Get('condominiums/:id/self-reading')
  status(@Param('id', ParseUUIDPipe) id: string, @Req() req: FieldRequest) {
    return this.svc.status(id, req.user);
  }

  /** Abre o período (ou muda o prazo do que está aberto). */
  @Audit('Abriu a autoleitura', { entity: 'condominium', condominium: true, detail: (req) => `até ${String(req.body?.closesOn).split('-').reverse().join('/')}` })
  @Post('condominiums/:id/self-reading')
  open(@Param('id', ParseUUIDPipe) id: string, @Body() dto: OpenSelfReadingDto, @Req() req: FieldRequest) {
    return this.svc.open(id, dto.closesOn, req.user);
  }

  @Audit('Encerrou a autoleitura', { entity: 'condominium', condominium: true })
  @Delete('condominiums/:id/self-reading')
  close(@Param('id', ParseUUIDPipe) id: string, @Req() req: FieldRequest) {
    return this.svc.close(id, req.user);
  }

  /** Troca o link da unidade (ex.: mudou o morador). O anterior para de funcionar. */
  @Audit('Trocou o link de autoleitura', { entity: 'unit' })
  @Post('units/:id/self-reading-link')
  renew(@Param('id', ParseUUIDPipe) id: string, @Req() req: FieldRequest) {
    return this.svc.renewLink(id, req.user);
  }
}

/** Página do morador: sem login, só com o link da unidade. */
@ApiTags('Público')
@Controller('public/autoleitura')
export class PublicSelfReadingController {
  constructor(private readonly svc: SelfReadingService) {}

  @Get(':token')
  @Header('Cache-Control', 'no-store')
  page(@Param('token') token: string) {
    return this.svc.page(token);
  }

  @Post(':token')
  submit(@Param('token') token: string, @Body() dto: SelfReadingDto) {
    return this.svc.submit(token, dto);
  }
}
