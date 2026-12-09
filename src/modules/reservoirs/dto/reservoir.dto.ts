import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsOptional, IsPositive, IsString, IsUUID, Length, Max, Min } from 'class-validator';

export class CreateReservoirDto {
  @ApiProperty({ example: 'Caixa superior - Torre 1' })
  @IsString()
  @Length(1, 200)
  name: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  deviceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  groupName?: string;

  @ApiPropertyOptional({ description: 'Condomínio do reservatório' })
  @IsOptional()
  @IsUUID()
  condominiumId?: string;

  @ApiProperty({ example: 20000 })
  @IsNumber()
  @IsPositive()
  capacityLiters: number;

  @ApiPropertyOptional({ example: 250 })
  @IsOptional()
  @IsNumber()
  @IsPositive()
  heightCm?: number;

  @ApiPropertyOptional({ default: 20 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  minLevelPercent?: number;

  @ApiPropertyOptional({ default: 95 })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(100)
  maxLevelPercent?: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}

export class UpdateReservoirDto extends PartialType(CreateReservoirDto) {}
