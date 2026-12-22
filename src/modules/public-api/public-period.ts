import { BadRequestException } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { zonedMidnight } from '../../common/utils/zoned.js';

export class PublicPeriodDto {
  @ApiPropertyOptional({ example: '2026-12-01', description: 'Início: data (00:00 de Brasília) ou data e hora ISO 8601. Padrão: início do ciclo de leitura atual do condomínio.' })
  @IsOptional()
  @IsString()
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31', description: 'Fim: data (o dia inteiro, em Brasília) ou data e hora ISO 8601. Padrão: agora.' })
  @IsOptional()
  @IsString()
  to?: string;
}

export class PublicReportPeriodDto extends PublicPeriodDto {
  @ApiPropertyOptional({ enum: ['json', 'csv', 'xlsx', 'pdf'], default: 'json' })
  @IsOptional()
  @IsIn(['json', 'csv', 'xlsx', 'pdf'])
  format?: 'json' | 'csv' | 'xlsx' | 'pdf';
}

/** Data sozinha vale no fuso da aplicação: o início começa à meia-noite e o fim inclui o dia todo. */
function parse(value: string | undefined, edge: 'from' | 'to'): Date | undefined {
  if (!value) return undefined;
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  const date = day ? zonedMidnight(+day[1], +day[2], +day[3] + (edge === 'to' ? 1 : 0), APP_TIMEZONE) : new Date(value);
  // Date.UTC aceita 31/02 e passa para março: confere se a data existe.
  const exists = !day || new Date(`${value}T00:00:00Z`).toISOString().startsWith(value);
  if (Number.isNaN(date.getTime()) || !exists) throw new BadRequestException(`Data inválida em ${edge}: use AAAA-MM-DD ou ISO 8601 com fuso`);
  return date;
}

export function resolvePublicPeriod(q: PublicPeriodDto): { from?: Date; to?: Date } {
  const from = parse(q.from, 'from');
  const to = parse(q.to, 'to');
  if (from && from >= (to ?? new Date())) throw new BadRequestException('O início do período precisa ser antes do fim');
  return { from, to };
}
