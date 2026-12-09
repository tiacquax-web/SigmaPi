import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsIn, IsInt, IsOptional, IsString, Max, Min } from 'class-validator';

export const BUCKETS = ['5 minutes', '15 minutes', '1 hour', '1 day', '1 week', '1 month'] as const;
export type Bucket = (typeof BUCKETS)[number];

export class PeriodQueryDto {
  @ApiPropertyOptional({ description: 'Início do período (ISO 8601). Padrão: 24h atrás.' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({ description: 'Fim do período (ISO 8601). Padrão: agora.' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;

  resolve(): { from: Date; to: Date } {
    const to = this.to ?? new Date();
    const from = this.from ?? new Date(to.getTime() - 24 * 3600 * 1000);
    return { from, to };
  }
}

export class SeriesQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({ description: 'Métrica (ex.: volume, level_percent)' })
  @IsOptional()
  @IsString()
  metric?: string;

  @ApiPropertyOptional({ enum: BUCKETS, description: 'Agregação por intervalo de tempo' })
  @IsOptional()
  @IsIn(BUCKETS as unknown as string[])
  bucket?: Bucket;
}

export class PaginationQueryDto {
  @ApiPropertyOptional({ default: 100 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  limit: number = 100;

  @ApiPropertyOptional({ default: 0 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset: number = 0;
}
