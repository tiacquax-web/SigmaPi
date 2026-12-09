import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsDate, IsNumber, IsOptional, IsString, ValidateNested } from 'class-validator';

export class ManualReadingDto {
  @ApiProperty({ description: 'ID externo do dispositivo na conexão' })
  @IsString()
  externalDeviceId: string;

  @ApiProperty()
  @Type(() => Date)
  @IsDate()
  time: Date;

  @ApiProperty({ example: 'volume' })
  @IsString()
  metric: string;

  @ApiProperty()
  @IsNumber()
  value: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  unit?: string;
}

export class ManualReadingsBatchDto {
  @ApiProperty({ type: [ManualReadingDto] })
  @IsArray()
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => ManualReadingDto)
  readings: ManualReadingDto[];
}
