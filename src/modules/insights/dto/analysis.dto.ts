import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { PeriodQueryDto } from '../../../common/dto/period-query.dto.js';
import { MeterUtility } from '../../../common/enums.js';

export class AnalysisQueryDto extends PeriodQueryDto {
  @ApiPropertyOptional({ description: 'Só um condomínio (vazio = todos). Padrão do período: últimos 30 dias.' })
  @IsOptional()
  @IsUUID()
  condominiumId?: string;

  @ApiPropertyOptional({ enum: MeterUtility, default: MeterUtility.WATER })
  @IsOptional()
  @IsEnum(MeterUtility)
  utility?: MeterUtility;
}
