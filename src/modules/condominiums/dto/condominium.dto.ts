import { CONTACT_ALERT_TOPICS, ContactAlertTopics } from '../entities/condo-contact.entity.js';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsDate, IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min, ValidateIf, ValidateNested, IsNumber, ArrayMaxSize, ArrayMinSize } from 'class-validator';

export class DigestSectionsDto {
  @IsOptional() @IsBoolean() consumption?: boolean;
  @IsOptional() @IsBoolean() leaks?: boolean;
  @IsOptional() @IsBoolean() anomalies?: boolean;
  @IsOptional() @IsBoolean() reservoirs?: boolean;
  @IsOptional() @IsBoolean() alerts?: boolean;
}

export class CondoSettingsDto {
  @ApiPropertyOptional({ type: () => DigestSectionsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => DigestSectionsDto)
  digest?: DigestSectionsDto;

  @ApiPropertyOptional({ description: 'Vazamento: litros por hora em todas as horas de madrugada (padrão 1)' })
  @IsOptional()
  @IsNumber()
  @Min(0.1)
  @Max(10000)
  leakMinLitersPerHour?: number;

  @ApiPropertyOptional({ description: 'Consumo fora do padrão: % acima da média (padrão 50)' })
  @IsOptional()
  @IsNumber()
  @Min(5)
  @Max(1000)
  anomalyHighPercent?: number;

  @ApiPropertyOptional({ description: 'Consumo fora do padrão: abaixo de % da média (padrão 30)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(95)
  anomalyLowPercent?: number;

  @ApiPropertyOptional({ description: 'Tarifa de água (R$ por m³, com esgoto) para estimar custo nas análises' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  waterTariff?: number;

  @ApiPropertyOptional({ description: 'Tarifa de energia (R$ por kWh)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  energyTariff?: number;

  @ApiPropertyOptional({ description: 'Tarifa de gás (R$ por m³)' })
  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1000)
  gasTariff?: number;
}

export class CreateCondominiumDto {
  @ApiProperty({ example: 'Condomínio Paulista Center' })
  @IsString()
  @Length(2, 200)
  name: string;

  @ApiPropertyOptional({ description: 'Código no seu sistema de gestão' })
  @IsOptional()
  @IsString()
  externalCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  document?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  address?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  city?: string;

  @ApiPropertyOptional({ description: 'Agrupamento usado nos medidores e reservatórios' })
  @IsOptional()
  @IsString()
  groupName?: string;

  @ApiPropertyOptional({ default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(28)
  billingDay?: number;

  @ApiPropertyOptional({ enum: ['webhook', 'email', 'off'], default: 'webhook' })
  @IsOptional()
  @IsIn(['webhook', 'email', 'off'])
  unitNotifications?: 'webhook' | 'email' | 'off';

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  digestEnabled?: boolean;

  @ApiPropertyOptional({ type: () => CondoSettingsDto, description: 'Ajustes sobre os padrões (vazio = padrão)' })
  @IsOptional()
  @ValidateNested()
  @Type(() => CondoSettingsDto)
  settings?: CondoSettingsDto;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;
}
export class UpdateCondominiumDto extends PartialType(CreateCondominiumDto) {}

export const CONTACT_ROLES = ['sindico', 'subsindico', 'administradora', 'zelador', 'conselho', 'manutencao', 'outro'] as const;

export class CreateContactDto {
  @ApiProperty()
  @IsString()
  @Length(2, 150)
  name: string;

  @ApiPropertyOptional({ enum: CONTACT_ROLES, default: 'sindico' })
  @IsOptional()
  @IsIn(CONTACT_ROLES as unknown as string[])
  role?: (typeof CONTACT_ROLES)[number];

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((o) => o.email !== '')
  @IsEmail()
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  notifyAlerts?: boolean;

  @ApiPropertyOptional({ enum: CONTACT_ALERT_TOPICS, default: 'all', description: 'Quais alertas recebe: todos, só reservatórios ou só consumo/medidores' })
  @IsOptional()
  @IsIn(CONTACT_ALERT_TOPICS)
  alertTopics?: ContactAlertTopics;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  notifyDigest?: boolean;
}
export class UpdateContactDto extends PartialType(CreateContactDto) {}

export class CreateUnitDto {
  @ApiPropertyOptional({ example: 'Torre A', description: 'Bloco/torre (vazio se não houver)' })
  @IsOptional()
  @IsString()
  @Length(0, 50)
  block?: string;

  @ApiProperty({ example: '101' })
  @IsString()
  @Length(1, 50)
  number: string;

  @ApiPropertyOptional({ description: 'Código da unidade no seu sistema de gestão' })
  @IsOptional()
  @IsString()
  externalCode?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  responsibleName?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @ValidateIf((o) => o.email !== '')
  @IsEmail()
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  notifyAlerts?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ type: [String], description: 'Medidores da unidade' })
  @IsOptional()
  @IsArray()
  @IsUUID('all', { each: true })
  meterIds?: string[];
}
export class UpdateUnitDto extends PartialType(CreateUnitDto) {}

export class PeriodDto {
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

  @ApiPropertyOptional({ enum: ['json', 'csv', 'xlsx', 'pdf'], default: 'json' })
  @IsOptional()
  @IsIn(['json', 'csv', 'xlsx', 'pdf'])
  format?: 'json' | 'csv' | 'xlsx' | 'pdf';
}

export class ManualReadingDto {
  @ApiProperty({ description: 'Medidor (id) de uma unidade deste condomínio.' })
  @IsUUID()
  meterId: string;

  @ApiProperty({ description: 'Data e hora da leitura (ISO 8601).' })
  @Type(() => Date)
  @IsDate()
  time: Date;

  @ApiProperty({ description: 'Leitura como aparece no visor (já com o multiplicador do medidor).' })
  @IsNumber()
  @Min(0)
  value: number;
}

export class ManualReadingsDto {
  @ApiProperty({ type: [ManualReadingDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5000)
  @ValidateNested({ each: true })
  @Type(() => ManualReadingDto)
  readings: ManualReadingDto[];
}

export class MetersUtilityDto {
  @ApiProperty({
    enum: ['water', 'gas', 'energy', 'mixed'],
    description: 'Tipo de medição fixo para todos os medidores do condomínio (inclusive os que entrarem depois). mixed = sem tipo fixo.',
  })
  @IsIn(['water', 'gas', 'energy', 'mixed'])
  utility: 'water' | 'gas' | 'energy' | 'mixed';
}
