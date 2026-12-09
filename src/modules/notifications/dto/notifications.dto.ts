import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsDate, IsEmail, IsInt, IsOptional, Max, Min } from 'class-validator';

export class SendReportDto {
  @ApiPropertyOptional({ description: 'Início (ISO 8601). Padrão: início do ciclo atual.' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @ApiPropertyOptional({ description: 'Fim (ISO 8601). Padrão: agora.' })
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;
}

export class TestEmailDto {
  @ApiProperty()
  @IsEmail()
  to: string;
}

export class LogQueryDto {
  @ApiPropertyOptional({ default: 200 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  limit?: number;
}
