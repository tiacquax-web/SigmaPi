import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsNumber, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { MeterUtility } from '../../../common/enums.js';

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
}

export class UpdateMeterDto extends PartialType(CreateMeterDto) {}
