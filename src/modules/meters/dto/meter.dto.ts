import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsNumber, IsOptional, IsString, IsUUID, Length, ValidateNested } from 'class-validator';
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
