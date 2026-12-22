import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsInt, Max, Min } from 'class-validator';
import { MAX_RAW_DAYS, MIN_RAW_DAYS } from './thinning.js';

export class UpdateRetentionDto {
  @ApiProperty({ description: 'Liga a limpeza automática das leituras mais antigas que o prazo' })
  @IsBoolean()
  enabled: boolean;

  @ApiProperty({ minimum: MIN_RAW_DAYS, maximum: MAX_RAW_DAYS, description: 'Dias em que todas as leituras ficam guardadas' })
  @IsInt()
  @Min(MIN_RAW_DAYS, { message: `O prazo mínimo é de ${MIN_RAW_DAYS} dias: o padrão de consumo aprende com esse período` })
  @Max(MAX_RAW_DAYS)
  rawDays: number;
}
