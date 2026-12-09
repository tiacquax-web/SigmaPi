import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsObject, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import { DeviceKind, DeviceStatus } from '../../../common/enums.js';
import { PaginationQueryDto } from '../../../common/dto/period-query.dto.js';

export class UpdateDeviceDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @Length(1, 200)
  name?: string;

  @ApiPropertyOptional({ enum: DeviceKind })
  @IsOptional()
  @IsEnum(DeviceKind)
  kind?: DeviceKind;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  location?: Record<string, unknown>;
}

export class DeviceQueryDto extends PaginationQueryDto {
  @ApiPropertyOptional({ enum: DeviceKind })
  @IsOptional()
  @IsEnum(DeviceKind)
  kind?: DeviceKind;

  @ApiPropertyOptional({ enum: DeviceStatus })
  @IsOptional()
  @IsEnum(DeviceStatus)
  status?: DeviceStatus;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  connectionId?: string;

  @ApiPropertyOptional({ description: 'Busca por nome ou ID externo' })
  @IsOptional()
  @IsString()
  search?: string;
}
