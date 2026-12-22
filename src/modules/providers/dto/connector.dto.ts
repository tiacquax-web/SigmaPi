import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Allow, ArrayMaxSize, IsArray, IsObject, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';

export class ConnectorSampleDto {
  @ApiProperty({ description: 'Mesmo formato de `settings` da conexão (baseUrl e generic.http)' })
  @IsObject()
  settings: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  credentials?: Record<string, string>;

  @ApiPropertyOptional({ description: 'Conexão já salva: usa as credenciais guardadas que não vierem aqui' })
  @IsOptional()
  @IsUUID()
  connectionId?: string;
}

export class ConnectorPreviewDto {
  @ApiProperty({ description: 'Exemplo da resposta, da mensagem ou das linhas da planilha' })
  @Allow()
  sample: unknown;

  @ApiPropertyOptional({ description: 'Mapeamento a testar (generic.map)' })
  @IsOptional()
  @IsObject()
  map?: Record<string, unknown>;

  @ApiPropertyOptional({ example: 'America/Sao_Paulo' })
  @IsOptional()
  @IsString()
  @MaxLength(60)
  timezone?: string;

  @ApiPropertyOptional({ description: 'Tópico MQTT do exemplo' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  topic?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  deviceId?: string;
}

export class ConnectorRowsDto {
  @ApiProperty({ type: [Object], description: 'Linhas da planilha: { "Coluna": "valor" }' })
  @IsArray()
  @ArrayMaxSize(5000)
  @IsObject({ each: true })
  rows: Record<string, unknown>[];

  @ApiPropertyOptional()
  @IsOptional()
  @IsObject()
  map?: Record<string, unknown>;
}
