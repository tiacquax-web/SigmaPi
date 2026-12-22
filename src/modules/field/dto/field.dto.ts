import { ApiProperty, ApiPropertyOptional, PickType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsDate, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';
import { OCCURRENCES, type Occurrence } from '../entities/field-reading.entity.js';

export class CreateFieldReadingDto {
  @ApiProperty({ description: 'Gerado no celular: reenviar o mesmo id não duplica a leitura' })
  @IsUUID()
  id: string;

  @ApiProperty()
  @IsUUID()
  meterId: string;

  @ApiPropertyOptional({ description: 'Valor do visor. Dispensado quando há ocorrência' })
  @IsOptional()
  @IsNumber()
  value?: number;

  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  readAt: Date;

  @ApiPropertyOptional({ enum: OCCURRENCES })
  @IsOptional()
  @IsIn(OCCURRENCES as unknown as string[])
  occurrence?: Occurrence;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @ApiPropertyOptional({ description: 'Foto em data URL (JPEG, PNG ou WebP, até 1,5 MB)' })
  @IsOptional()
  @IsString()
  @MaxLength(2_100_000)
  photo?: string;

  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(-90) @Max(90) latitude?: number;
  @ApiPropertyOptional() @IsOptional() @IsNumber() @Min(-180) @Max(180) longitude?: number;
}

/** Autoleitura: o que o morador envia pela página do link. */
export class SelfReadingDto extends PickType(CreateFieldReadingDto, ['id', 'meterId'] as const) {
  @ApiProperty()
  @IsNumber()
  value: number;

  @ApiProperty({ description: 'Foto em data URL (JPEG, PNG ou WebP, até 1,5 MB)' })
  @IsString()
  @MaxLength(2_100_000)
  photo: string;
}

export class OpenSelfReadingDto {
  @ApiProperty({ example: '2026-12-27', description: 'Último dia para o morador enviar (horário de Brasília)' })
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Informe o prazo' })
  closesOn: string;
}

export class FieldQueryDto {
  @ApiPropertyOptional({ enum: ['review', 'accepted', 'rejected'] })
  @IsOptional()
  @IsIn(['review', 'accepted', 'rejected'])
  status?: 'review' | 'accepted' | 'rejected';

  @ApiPropertyOptional() @IsOptional() @IsUUID() condominiumId?: string;
  @ApiPropertyOptional() @IsOptional() @IsUUID() meterId?: string;

  @ApiPropertyOptional({ default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}

export class ReviewFieldReadingDto {
  @ApiProperty({ enum: ['accept', 'reject'] })
  @IsIn(['accept', 'reject'])
  action: 'accept' | 'reject';

  @ApiPropertyOptional({ description: 'Valor corrigido depois de ver a foto' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1e9)
  value?: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class FieldSettingsDto {
  @ApiPropertyOptional({ description: 'Leitura sem foto vai para conferência (padrão: sim)' })
  @IsOptional()
  @IsBoolean()
  requirePhoto?: boolean;

  @ApiPropertyOptional({ description: 'Guardar a localização do celular em cada leitura (padrão: não)' })
  @IsOptional()
  @IsBoolean()
  saveLocation?: boolean;

  @ApiPropertyOptional({ description: 'Conferir a foto com IA (padrão: não). Só funciona se a plataforma liberou uma cota para a empresa' })
  @IsOptional()
  @IsBoolean()
  aiReading?: boolean;

  @ApiPropertyOptional({ description: 'Conferir toda leitura enviada pelo morador (padrão: sim)' })
  @IsOptional()
  @IsBoolean()
  reviewSelf?: boolean;
}
