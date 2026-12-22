import { Body, Controller, ForbiddenException, Get, Param, ParseUUIDPipe, Patch, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { CondoScoped, MinRole, UserRole } from '../auth/roles.js';
import { AiQueueService } from './ai-queue.service.js';
import { CreateFieldReadingDto, FieldQueryDto, FieldSettingsDto, ReviewFieldReadingDto } from './dto/field.dto.js';
import { FieldActor, FieldService } from './field.service.js';

type FieldRequest = { user: FieldActor & { role: UserRole } };

/** Celular do leiturista. O perfil "Leitura" (viewer) vê o painel, mas não registra leituras. */
@ApiTags('Gestão: Leitura em campo')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@CondoScoped()
@Controller('admin/field')
export class FieldController {
  constructor(
    private readonly svc: FieldService,
    private readonly ai: AiQueueService,
  ) {}

  private reader(req: FieldRequest) {
    if (req.user.role === UserRole.VIEWER) throw new ForbiddenException('Seu perfil não registra leituras');
    return req.user;
  }

  @MinRole(UserRole.READER)
  @Get('condominiums')
  condominiums(@Req() req: FieldRequest) {
    return this.svc.condominiums(this.reader(req));
  }

  /** Unidades, medidores e leituras anteriores, para o celular trabalhar sem internet. */
  @MinRole(UserRole.READER)
  @Get('condominiums/:id/package')
  package(@Param('id', ParseUUIDPipe) id: string, @Req() req: FieldRequest) {
    return this.svc.package(id, this.reader(req));
  }

  @MinRole(UserRole.READER)
  @Post('readings')
  async create(@Body() dto: CreateFieldReadingDto, @Req() req: FieldRequest) {
    const saved = await this.svc.create(dto, this.reader(req));
    if (saved.aiStatus === 'pending') this.ai.kick();
    return saved;
  }

  @Get('readings')
  list(@Query() q: FieldQueryDto, @Req() req: FieldRequest) {
    return this.svc.list(q, req.user);
  }

  @Get('readings/:id/photo')
  async photo(@Param('id', ParseUUIDPipe) id: string, @Req() req: FieldRequest, @Res() res: Response) {
    const p = await this.svc.photo(id, req.user);
    res.setHeader('Content-Type', p.contentType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.send(p.bytes);
  }

  @MinRole(UserRole.OPERATOR)
  @Post('readings/:id/review')
  review(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ReviewFieldReadingDto, @Req() req: FieldRequest) {
    return this.svc.review(id, dto, req.user);
  }

  @Get('settings')
  async settings() {
    return { ...(await this.svc.settings()), ai: await this.svc.aiQuota() };
  }

  @MinRole(UserRole.ADMIN)
  @Patch('settings')
  async updateSettings(@Body() dto: FieldSettingsDto, @Req() req: FieldRequest) {
    if (req.user.condominiumId) throw new ForbiddenException('Ajuste da empresa toda');
    return { ...(await this.svc.updateSettings(dto)), ai: await this.svc.aiQuota() };
  }
}
