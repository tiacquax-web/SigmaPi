import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsIn, IsNumber, IsObject, IsOptional, IsPositive, IsString, IsUUID, Length, Max, Min, ValidateNested } from 'class-validator';

export class ReservoirLabelsDto {
  @IsOptional() @IsString() @Length(0, 80) critical?: string | null;
  @IsOptional() @IsString() @Length(0, 80) low?: string | null;
  @IsOptional() @IsString() @Length(0, 80) high?: string | null;
  @IsOptional() @IsString() @Length(0, 80) overflow?: string | null;
}

export class ReservoirSettingsDto {
  @ApiPropertyOptional({ description: 'Abaixo disso o nível é crítico (%)' })
  @IsOptional() @IsNumber() @Min(0) @Max(100)
  criticalLevelPercent?: number | null;

  @ApiPropertyOptional({ description: 'Acima disso há transbordo (%)' })
  @IsOptional() @IsNumber() @Min(0) @Max(100)
  overflowLevelPercent?: number | null;

  @ApiPropertyOptional({ description: 'Reserva de incêndio (%)' })
  @IsOptional() @IsNumber() @Min(0) @Max(100)
  fireReservePercent?: number | null;

  @ApiPropertyOptional({ description: 'Distância do sensor até o fundo (cm)' })
  @IsOptional() @IsNumber() @Min(-10000) @Max(10000)
  sensorOffsetCm?: number | null;

  @ApiPropertyOptional({ type: ReservoirLabelsDto })
  @IsOptional() @IsObject() @ValidateNested() @Type(() => ReservoirLabelsDto)
  labels?: ReservoirLabelsDto;

  @ApiPropertyOptional({ enum: ['cilindro', 'caixa', 'cisterna'] })
  @IsOptional() @IsIn(['cilindro', 'caixa', 'cisterna'])
  shape?: 'cilindro' | 'caixa' | 'cisterna';

  @ApiPropertyOptional({ description: 'Seguir capacidade, altura e faixas do provedor' })
  @IsOptional() @IsBoolean()
  syncFromProvider?: boolean;
}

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
  condominiumId?: string | null;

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

  @ApiPropertyOptional({ type: ReservoirSettingsDto })
  @IsOptional()
  @IsObject()
  @ValidateNested()
  @Type(() => ReservoirSettingsDto)
  settings?: ReservoirSettingsDto;
}

export class UpdateReservoirDto extends PartialType(CreateReservoirDto) {}
