import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { AdminKeyGuard, PlatformOnly } from '../../common/guards/admin-key.guard.js';
import { MinRole, UserRole } from '../auth/roles.js';
import { CreateLeadDto, UpdateLeadDto } from './dto/lead.dto.js';
import { LeadsService } from './leads.service.js';

/** Formulário "Solicitar orçamento" do site institucional (sem login). */
@ApiTags('Público')
@Controller('public/orcamentos')
export class PublicLeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Post()
  @HttpCode(201)
  create(@Body() dto: CreateLeadDto, @Req() req: Request) {
    const fwd = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim();
    return this.leads.create(dto, (fwd || req.socket.remoteAddress || '').slice(0, 64) || null);
  }
}

/** Pedidos de orçamento recebidos pelo site: só a administração da plataforma. */
@ApiTags('Plataforma: Orçamentos')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@PlatformOnly()
@MinRole(UserRole.ADMIN)
@Controller('platform/orcamentos')
export class PlatformLeadsController {
  constructor(private readonly leads: LeadsService) {}

  @Get()
  list() {
    return this.leads.list();
  }

  @Patch(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateLeadDto) {
    return this.leads.update(id, dto);
  }
}
