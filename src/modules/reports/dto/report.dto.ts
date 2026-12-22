import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { BUCKETS, Bucket, PeriodQueryDto } from '../../../common/dto/period-query.dto.js';

export class ReportQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({ description: 'Filtra por agrupamento (condomínio, cliente, região)' })
  @IsOptional()
  @IsString()
  group?: string;

  @ApiPropertyOptional({ enum: BUCKETS, default: '1 day' })
  @IsOptional()
  @IsIn(BUCKETS as unknown as string[])
  bucket?: Bucket;

  @ApiPropertyOptional({ enum: ['json', 'csv', 'xlsx', 'pdf'], default: 'json' })
  @IsOptional()
  @IsIn(['json', 'csv', 'xlsx', 'pdf'])
  format?: 'json' | 'csv' | 'xlsx' | 'pdf';
}
