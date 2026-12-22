import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsEnum, IsIn, IsOptional, IsString, IsUUID } from 'class-validator';
import { MeterUtility } from '../../../common/enums.js';

const list = ({ value }: { value: unknown }) =>
  (Array.isArray(value) ? value : String(value ?? '').split(','))
    .flatMap((v) => String(v).split(','))
    .map((v) => v.trim())
    .filter(Boolean);

export class CompareQueryDto {
  @ApiProperty({ enum: ['meter', 'reservoir'], description: 'Medidores (totalizador) ou reservatórios (saída de água pela descida do nível)' })
  @IsIn(['meter', 'reservoir'])
  kind: 'meter' | 'reservoir';

  @ApiProperty({
    description: 'Até 4 períodos separados por vírgula, o primeiro é o principal. Um dia: 2026-12-18. Período: 2026-12-01..2026-12-31.',
    example: '2026-12-18,2026-12-17',
  })
  @Transform(list)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @IsString({ each: true })
  periods: string[];

  @ApiPropertyOptional({ description: 'Só estes medidores/reservatórios (ids separados por vírgula). Vazio = todos (sem o medidor geral).' })
  @IsOptional()
  @Transform(list)
  @IsArray()
  @ArrayMaxSize(500)
  @IsUUID('all', { each: true })
  ids?: string[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  condominiumId?: string;

  @ApiPropertyOptional({ enum: MeterUtility, default: MeterUtility.WATER })
  @IsOptional()
  @IsEnum(MeterUtility)
  utility?: MeterUtility;

  @ApiPropertyOptional({ enum: ['hour', 'day'], description: 'Padrão: hora a hora quando todos os períodos têm até 3 dias' })
  @IsOptional()
  @IsIn(['hour', 'day'])
  bucket?: 'hour' | 'day';

  @ApiPropertyOptional({ enum: ['json', 'csv', 'xlsx', 'pdf'], default: 'json' })
  @IsOptional()
  @IsIn(['json', 'csv', 'xlsx', 'pdf'])
  format?: 'json' | 'csv' | 'xlsx' | 'pdf';
}
