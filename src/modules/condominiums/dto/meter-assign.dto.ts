import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsEnum, IsOptional, IsString, IsUUID, MaxLength, ValidateIf, ValidateNested } from 'class-validator';
import { MeterUtility } from '../../../common/enums.js';

/**
 * Uma linha da associação em lote. O medidor é achado pelo id, pelo dispositivo (id interno ou
 * id na integração) ou pelo código; se não existir, é criado a partir do dispositivo.
 */
export class MeterAssignRowDto {
  @ApiPropertyOptional({ description: 'Medidor já cadastrado' })
  @IsOptional()
  @IsUUID()
  meterId?: string;

  @ApiPropertyOptional({ description: 'Dispositivo (id interno do SigmaPi)' })
  @IsOptional()
  @IsUUID()
  deviceId?: string;

  @ApiPropertyOptional({ description: 'Id do dispositivo na integração (ex.: device_id da GroupLink)', example: '128432' })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  deviceExternalId?: string;

  @ApiPropertyOptional({ description: 'Código / nº de série do medidor (padrão: id do dispositivo)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  code?: string;

  @ApiPropertyOptional({ description: 'Nome do medidor (padrão: nome do dispositivo)' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  name?: string;

  @ApiPropertyOptional({ enum: MeterUtility })
  @IsOptional()
  @IsEnum(MeterUtility)
  utility?: MeterUtility;

  @ApiPropertyOptional({ description: 'Condomínio (id). null tira o medidor do condomínio.', nullable: true })
  @IsOptional()
  @ValidateIf((o) => o.condominiumId !== null)
  @IsUUID()
  condominiumId?: string | null;

  @ApiPropertyOptional({ description: 'Nome do condomínio (criado se não existir)', example: 'East Side Méier' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  condominiumName?: string;

  @ApiPropertyOptional({ example: 'Bloco A' })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  block?: string;

  @ApiPropertyOptional({ description: 'Unidade (apto, casa, loja). Vazio: usa o nome do medidor.', example: '101' })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  unit?: string;

  @ApiPropertyOptional({ description: 'Medidor geral (entrada do condomínio)' })
  @IsOptional()
  @IsBoolean()
  mainMeter?: boolean;
}

export class MeterAssignDto {
  @ApiProperty({ type: () => [MeterAssignRowDto] })
  @IsArray()
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => MeterAssignRowDto)
  rows: MeterAssignRowDto[];

  @ApiPropertyOptional({ description: 'Só mostra o que seria feito, sem gravar' })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}
