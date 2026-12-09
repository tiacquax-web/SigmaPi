import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsObject, IsOptional, IsString, Length } from 'class-validator';

export class CreateProviderConnectionDto {
  @ApiProperty({ example: 'grouplink', description: 'Código do provedor (GET /api/admin/providers)' })
  @IsString()
  providerCode: string;

  @ApiProperty({ example: 'GroupLink - Condomínio Central' })
  @IsString()
  @Length(2, 150)
  name: string;

  @ApiPropertyOptional({ example: { apiToken: '***', baseUrl: 'https://...' } })
  @IsOptional()
  @IsObject()
  credentials?: Record<string, string>;

  @ApiPropertyOptional({ description: 'Sobrescreve configurações padrão do adaptador (paths, fieldMap...)' })
  @IsOptional()
  @IsObject()
  settings?: Record<string, unknown>;

  @ApiPropertyOptional({ description: 'Segredo para validar webhooks recebidos' })
  @IsOptional()
  @IsString()
  webhookSecret?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class UpdateProviderConnectionDto extends PartialType(CreateProviderConnectionDto) {}
