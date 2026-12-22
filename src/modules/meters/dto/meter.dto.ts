import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsDate, IsEnum, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Length, MaxLength, Min, ValidateNested } from 'class-validator';
import { MeterUtility } from '../../../common/enums.js';

export class MeterSettingsDto {
  @ApiPropertyOptional({ description: 'Não apontar suspeita de vazamento neste medidor' })
  @IsOptional()
  @IsBoolean()
  ignoreLeak?: boolean;

  @ApiPropertyOptional({ description: 'Não apontar consumo fora do padrão neste medidor' })
  @IsOptional()
  @IsBoolean()
  ignoreAnomaly?: boolean;

  @ApiPropertyOptional({ description: 'Medidor geral do condomínio: fora da soma das unidades, usado no balanço geral x unidades' })
  @IsOptional()
  @IsBoolean()
  mainMeter?: boolean;
}

export class CreateMeterDto {
  @ApiProperty({ example: 'HD-000123' })
  @IsString()
  @Length(1, 100)
  code: string;

  @ApiProperty({ example: 'Apto 101 - Bloco A' })
  @IsString()
  @Length(1, 200)
  name: string;

  @ApiPropertyOptional({ description: 'Dispositivo de telemetria associado' })
  @IsOptional()
  @IsUUID()
  deviceId?: string;

  @ApiPropertyOptional({ enum: MeterUtility, default: MeterUtility.WATER })
  @IsOptional()
  @IsEnum(MeterUtility)
  utility?: MeterUtility;

  @ApiPropertyOptional({ default: 'm3' })
  @IsOptional()
  @IsString()
  unit?: string;

  @ApiPropertyOptional({ example: 'Apto 101' })
  @IsOptional()
  @IsString()
  consumerUnit?: string;

  @ApiPropertyOptional({ example: 'Condomínio Central' })
  @IsOptional()
  @IsString()
  groupName?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsNumber()
  multiplier?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional({ type: () => MeterSettingsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => MeterSettingsDto)
  settings?: MeterSettingsDto;
}

export class UpdateMeterDto extends PartialType(CreateMeterDto) {}

export class ReplaceMeterDto {
  @ApiPropertyOptional({ description: 'Quando o medidor foi trocado (ISO 8601). Padrão: agora.' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  replacedAt?: Date;

  @ApiPropertyOptional({ description: 'Código / nº de série do medidor novo. Padrão: mantém o atual (ex.: troca só do rádio).' })
  @IsOptional()
  @IsString()
  @Length(1, 100)
  code?: string;

  @ApiPropertyOptional({ description: 'Dispositivo de telemetria do medidor novo. Padrão: o mesmo de hoje (rádio reaproveitado).' })
  @IsOptional()
  @IsUUID()
  deviceId?: string;

  @ApiPropertyOptional({ description: 'Multiplicador do medidor novo. Padrão: o mesmo de hoje.' })
  @IsOptional()
  @IsNumber()
  @IsPositive()
  multiplier?: number;

  @ApiPropertyOptional({ description: 'Leitura do visor do medidor retirado. Padrão: a última leitura recebida antes da troca.' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  oldFinalReading?: number;

  @ApiProperty({ description: 'Leitura do visor do medidor novo na instalação.', example: 0 })
  @IsNumber()
  @Min(0)
  newInitialReading: number;

  @ApiPropertyOptional({ example: 'Medidor travado' })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  reason?: string;
}
