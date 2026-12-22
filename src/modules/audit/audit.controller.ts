import { Controller, Get, Param, ParseUUIDPipe, Query, Req, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import type { Response } from 'express';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { MinRole, UserRole } from '../auth/roles.js';
import { toCsv } from '../reports/csv.js';
import { AuditChange, AuditService } from './audit.service.js';

export class AuditQueryDto {
  @ApiPropertyOptional() @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  @ApiPropertyOptional() @IsOptional() @Type(() => Date) @IsDate() to?: Date;
  @ApiPropertyOptional() @IsOptional() @IsUUID() condominiumId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() actorId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(60) entity?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) entityId?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(100) search?: string;
  @ApiPropertyOptional() @IsOptional() @Matches(/^\d{1,18}$/) before?: string;
  @ApiPropertyOptional() @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(200) limit?: number;
  @ApiPropertyOptional({ enum: ['json', 'csv'] }) @IsOptional() @IsIn(['json', 'csv']) format?: 'json' | 'csv';
}

type AuditRequest = { user?: { isPlatformAdmin?: boolean } };

const ACTION: Record<string, string> = { create: 'Criou', update: 'Alterou', delete: 'Excluiu', action: 'Ação' };
const show = (v: unknown) => (v === null || v === undefined ? '(vazio)' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Quem alterou o quê. Só para administradores da empresa. */
@ApiTags('Gestão: Registro de alterações')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@MinRole(UserRole.ADMIN)
@Controller('admin/audit')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  @Get()
  async list(@Query() q: AuditQueryDto, @Req() req: AuditRequest, @Res() res: Response) {
    const filters = { ...q, internal: !!req.user?.isPlatformAdmin };
    if (q.format !== 'csv') {
      res.json(await this.audit.list(filters));
      return;
    }
    const rows = await this.audit.exportRows(filters);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="alteracoes.csv"');
    res.send(
      toCsv(
        rows.map((r) => ({
          data: r.at,
          quem: r.actorName,
          email: r.actorEmail,
          acao: r.label ?? ACTION[String(r.action)] ?? r.action,
          tipo: r.entity,
          registro: r.entityName,
          alteracoes: (r.changes as AuditChange[]).map((c) => (c.secret ? `${c.field} alterado` : `${c.field}: ${show(c.from)} → ${show(c.to)}`)).join('; '),
          ip: r.ip,
        })),
      ),
    );
  }

  @Get('actors')
  actors() {
    return this.audit.actors();
  }

  /** Detalhe de uma operação que mexeu em vários registros. */
  @Get('requests/:requestId/:entity/:action')
  group(@Param('requestId', ParseUUIDPipe) requestId: string, @Param('entity') entity: string, @Param('action') action: string, @Req() req: AuditRequest) {
    return this.audit.group(requestId, entity, action, !!req.user?.isPlatformAdmin);
  }
}
