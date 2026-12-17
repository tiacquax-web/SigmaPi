import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEmail, IsIn, IsInt, IsOptional, IsString, Length, Max, MaxLength, Min } from 'class-validator';
import { LEAD_STATUSES, LeadStatus } from '../lead.entity.js';

export const LEAD_PROFILES = ['empresa_medicao', 'administradora', 'prestadora', 'condominio', 'construtora', 'outro'];
export const LEAD_UTILITIES = ['agua', 'gas', 'energia', 'reservatorios'];
export const LEAD_MEASUREMENTS = ['fotomedicao', 'telemetria', 'iot', 'planilha', 'leitura_manual'];

const trim = Transform(({ value }) => (typeof value === 'string' ? value.trim() : value));

/** Formulário "Solicitar orçamento" do site. */
export class CreateLeadDto {
  @ApiProperty() @trim @IsString() @Length(2, 120, { message: 'Informe seu nome' }) name: string;
  @ApiProperty() @trim @IsEmail({}, { message: 'E-mail inválido' }) @MaxLength(160) email: string;
  @ApiPropertyOptional() @trim @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @ApiPropertyOptional() @trim @IsOptional() @IsString() @MaxLength(160) company?: string;
  @ApiPropertyOptional({ enum: LEAD_PROFILES }) @IsOptional() @IsIn(LEAD_PROFILES) profile?: string;
  @ApiPropertyOptional() @trim @IsOptional() @IsString() @MaxLength(80) city?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  units?: number;

  @ApiPropertyOptional({ description: 'Condomínios atendidos' })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  condominiums?: number;

  @ApiPropertyOptional({ enum: LEAD_MEASUREMENTS, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(LEAD_MEASUREMENTS.length)
  @IsIn(LEAD_MEASUREMENTS, { each: true })
  measurementTypes?: string[];

  @ApiPropertyOptional({ enum: LEAD_UTILITIES, isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(LEAD_UTILITIES.length)
  @IsIn(LEAD_UTILITIES, { each: true })
  utilities?: string[];

  @ApiPropertyOptional() @trim @IsOptional() @IsString() @MaxLength(3000) message?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(120) source?: string;

  /** Armadilha para robôs: campo escondido no site, pessoas deixam vazio. */
  @ApiPropertyOptional({ description: 'Deixe vazio' }) @IsOptional() @IsString() @MaxLength(200) website?: string;
}

export class UpdateLeadDto {
  @ApiPropertyOptional({ enum: LEAD_STATUSES }) @IsOptional() @IsIn(LEAD_STATUSES) status?: LeadStatus;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(5000) notes?: string;
}
