import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsEnum, IsNumber, IsOptional, IsString, IsUrl, IsUUID, Length, ValidateNested, IsEmail, ValidateIf } from 'class-validator';
import { AlertCondition, AlertSeverity, AlertStatus, DeviceKind } from '../../../common/enums.js';
import { PaginationQueryDto } from '../../../common/dto/period-query.dto.js';

export class AlertNotifyDto {
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsEmail({}, { each: true })
  emails?: string[];

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @IsUrl({ require_tld: false }, { each: true })
  webhookUrls?: string[];
}

export class CreateAlertRuleDto {
  @ApiProperty({ example: 'Reservatório abaixo de 20%' })
  @IsString()
  @Length(2, 200)
  name: string;

  @ApiPropertyOptional({ description: 'Dispositivo específico. Vazio = vale para todos do tipo deviceKind.' })
  @IsOptional()
  @IsUUID()
  deviceId?: string;

  @ApiPropertyOptional({ description: 'Só os dispositivos deste condomínio. Vazio = regra padrão (todos).' })
  @IsOptional()
  @ValidateIf((_o, v) => v !== null)
  @IsUUID()
  condominiumId?: string | null;

  @ApiPropertyOptional({ enum: DeviceKind })
  @IsOptional()
  @IsEnum(DeviceKind)
  deviceKind?: DeviceKind;

  @ApiProperty({ example: 'level_percent' })
  @IsString()
  metric: string;

  @ApiProperty({ enum: AlertCondition })
  @IsEnum(AlertCondition)
  condition: AlertCondition;

  @ApiProperty({ example: 20 })
  @IsNumber()
  threshold: number;

  @ApiPropertyOptional({ enum: AlertSeverity })
  @IsOptional()
  @IsEnum(AlertSeverity)
  severity?: AlertSeverity;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  autoResolve?: boolean;

  @ApiPropertyOptional({ type: AlertNotifyDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AlertNotifyDto)
  notify?: AlertNotifyDto;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class UpdateAlertRuleDto extends PartialType(CreateAlertRuleDto) {}

export class AlertQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: AlertStatus })
  @IsOptional()
  @IsEnum(AlertStatus)
  status?: AlertStatus;

  @ApiPropertyOptional({ enum: AlertSeverity })
  @IsOptional()
  @IsEnum(AlertSeverity)
  severity?: AlertSeverity;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  deviceId?: string;
}

export class AcknowledgeAlertDto {
  @ApiPropertyOptional({ description: 'Quem reconheceu o alerta' })
  @IsOptional()
  @IsString()
  by?: string;
}
