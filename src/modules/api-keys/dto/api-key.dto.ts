import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayNotEmpty, IsArray, IsDate, IsEnum, IsOptional, IsString, Length } from 'class-validator';
import { ApiScope } from '../../../common/enums.js';

export class CreateApiKeyDto {
  @ApiProperty({ example: 'ERP financeiro' })
  @IsString()
  @Length(2, 150)
  name: string;

  @ApiProperty({ enum: ApiScope, isArray: true })
  @IsArray()
  @ArrayNotEmpty()
  @IsEnum(ApiScope, { each: true })
  scopes: ApiScope[];

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Date)
  @IsDate()
  expiresAt?: Date;
}
