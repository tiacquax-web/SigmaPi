import { PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsDate, IsIn, IsInt, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, MaxLength, Min, ValidateBy, ValidateIf, ValidateNested } from 'class-validator';
import { BILLING_UTILITIES, BillingUtility, EXPORT_COLUMNS, ExportColumn } from '../entities/billing.entities.js';

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
/** Até 10 linhas de até 60 textos curtos. */
const IsIntro = () =>
  ValidateBy({
    name: 'exportIntro',
    validator: {
      validate: (v) => Array.isArray(v) && v.length <= 10 && v.every((r) => Array.isArray(r) && r.length <= 60 && r.every((c) => typeof c === 'string' && c.length <= 200)),
      defaultMessage: () => 'As linhas antes do cabeçalho são muitas ou longas demais (até 10 linhas)',
    },
  });
const notNull = ValidateIf((_o, v) => v !== null && v !== undefined);

export class TariffTierDto {
  @notNull @IsNumber() @Min(0) @Max(1e9) upTo: number | null;
  @IsNumber() @Min(0) @Max(1e6) price: number;
  @notNull @IsNumber() @Min(0) @Max(1e6) sewagePrice?: number | null;
  @IsOptional() @IsBoolean() fixed?: boolean;
}

export class TariffDefinitionDto {
  @IsIn(['progressiva', 'unica']) mode: 'progressiva' | 'unica';
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => TariffTierDto) tiers: TariffTierDto[];
  @notNull @IsNumber() @Min(0) @Max(300) sewagePercent?: number | null;
  @notNull @IsNumber() @Min(0) @Max(1e6) fixedFee?: number | null;
}

export class TariffVersionDto {
  @Matches(DAY, { message: 'Data de início inválida (AAAA-MM-DD)' }) validFrom: string;
  @ValidateNested() @Type(() => TariffDefinitionDto) definition: TariffDefinitionDto;
}

export class SaveTariffDto {
  /** Vazio = tarifa disponível para todos os condomínios da empresa. */
  @notNull @IsUUID() condominiumId?: string | null;
  @IsString() @Length(2, 120) name: string;
  @IsIn(BILLING_UTILITIES) utility: BillingUtility;
  @IsIn(['concessionaria', 'propria']) kind: 'concessionaria' | 'propria';
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @ValidateNested({ each: true }) @Type(() => TariffVersionDto) versions: TariffVersionDto[];
}

export class BillingSettingsDto {
  @IsOptional() @IsIn(['m3_medio', 'concessionaria', 'propria']) modality?: 'm3_medio' | 'concessionaria' | 'propria';
  @IsOptional() @IsIn(['conta', 'unidades']) averageBase?: 'conta' | 'unidades';
  @IsOptional() @IsIn(['condominio', 'igual', 'consumo', 'excedente', 'fracao']) differenceMode?: 'condominio' | 'igual' | 'consumo' | 'excedente' | 'fracao';
  @IsOptional() @IsNumber() @Min(0) @Max(1e6) excessFrom?: number;
  @IsOptional() @IsBoolean() shareCredit?: boolean;
  @IsOptional() @IsIn(['exato', 'inteiro', 'truncado']) rounding?: 'exato' | 'inteiro' | 'truncado';
  @IsOptional() @IsNumber() @Min(0.0001) @Max(10000) conversionFactor?: number;
  @IsOptional() @IsNumber() @Min(0) @Max(100000) serviceFee?: number;
  @IsOptional() @IsString() @MaxLength(60) serviceFeeLabel?: string;
  @IsOptional() @IsString() @MaxLength(10) chargedUnit?: string;
  @IsOptional() @IsInt() @Min(0) @Max(31) toleranceDays?: number;
  @IsOptional() @IsInt() @Min(1) @Max(24) averageCycles?: number;
  @IsOptional() @IsBoolean() includeWithoutMeter?: boolean;
}

export class SaveConfigDto {
  @notNull @IsUUID() tariffId?: string | null;
  @ValidateNested() @Type(() => BillingSettingsDto) settings: BillingSettingsDto;
}

export class UnitSettingDto {
  @IsUUID() unitId: string;
  @IsBoolean() commonArea: boolean;
  @notNull @IsNumber() @Min(0) @Max(1e6) idealFraction: number | null;
}
export class SaveUnitSettingsDto {
  @IsArray() @ArrayMaxSize(5000) @ValidateNested({ each: true }) @Type(() => UnitSettingDto) units: UnitSettingDto[];
}

export class ExportColumnDto {
  @IsIn(EXPORT_COLUMNS) key: ExportColumn;
  @IsInt() @Min(1) @Max(200) width: number;
  @IsOptional() @IsString() @MaxLength(100) title?: string;
  @IsOptional() @IsString() @MaxLength(150) text?: string;
}

export class TemplateDto {
  @IsOptional() @IsString() @MaxLength(80) slipTitle?: string;
  @IsOptional() @IsIn([1, 2, 3]) slipsPerPage?: 1 | 2 | 3;
  @IsOptional() @IsBoolean() showHistory?: boolean;
  @IsOptional() @IsBoolean() showBreakdown?: boolean;
  @IsOptional() @IsBoolean() showBill?: boolean;
  @IsOptional() @IsBoolean() showResponsible?: boolean;
  @IsOptional() @IsString() @MaxLength(400) message?: string;
  @IsOptional() @IsString() @MaxLength(150) emailSubject?: string;
  @IsOptional() @IsString() @MaxLength(2000) emailMessage?: string;
  @IsOptional() @IsString() @MaxLength(60) exportName?: string;
  @IsOptional() @IsIn(['csv', 'txt', 'fixo', 'xlsx']) exportFormat?: 'csv' | 'txt' | 'fixo' | 'xlsx';
  @IsOptional() @IsIn([';', ',', '|', 'tab']) exportSeparator?: ';' | ',' | '|' | 'tab';
  @IsOptional() @IsBoolean() exportHeader?: boolean;
  @IsOptional() @IsIn([',', '.', 'centavos']) exportDecimal?: ',' | '.' | 'centavos';
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(60) @ValidateNested({ each: true }) @Type(() => ExportColumnDto) exportColumns?: ExportColumnDto[];
  @IsOptional() @IsIn([0, 1, 2, 3]) exportVolumeDigits?: 0 | 1 | 2 | 3;
  @IsOptional() @IsIn(['auto', 'utf8', 'latin1']) exportEncoding?: 'auto' | 'utf8' | 'latin1';
  @IsOptional() @IsIntro() exportIntro?: string[][];
  @IsOptional() @IsString() @MaxLength(150) exportDescription?: string;
}

export class BillDto {
  @notNull @IsNumber() @Min(0) @Max(1e10) total?: number | null;
  @notNull @IsNumber() @Min(0) @Max(1e10) volume?: number | null;
  @notNull @IsString() @MaxLength(60) number?: string | null;
  @notNull @Matches(DAY) dueDate?: string | null;
  @notNull @Matches(DAY, { message: 'Data da próxima leitura inválida' }) nextReading?: string | null;
  @notNull @IsString() @MaxLength(1000) notes?: string | null;
}

export class CreateCycleDto {
  @IsIn(BILLING_UTILITIES) utility: BillingUtility;
  @Matches(/^\d{4}-(0[1-9]|1[0-2])$/, { message: 'Referência no formato AAAA-MM' }) reference: string;
  @Type(() => Date) @IsDate() from: Date;
  @Type(() => Date) @IsDate() to: Date;
  @notNull @Matches(DAY, { message: 'Vencimento inválido' }) dueDate?: string | null;
  @IsOptional() @ValidateNested() @Type(() => BillDto) bill?: BillDto;
}
export class UpdateCycleDto extends PartialType(CreateCycleDto) {}

export class OverrideDto {
  @IsUUID() meterId: string;
  /** media = usar o consumo sugerido; manual = usar `value`; limpar = voltar à leitura. */
  @IsIn(['media', 'manual', 'limpar']) mode: 'media' | 'manual' | 'limpar';
  @ValidateIf((o) => o.mode === 'manual') @IsNumber() @Min(0) @Max(1e9) value?: number;
  @ValidateIf((o) => o.mode !== 'limpar') @IsString() @Length(3, 300, { message: 'Informe o motivo' }) reason?: string;
}

export class AdjustmentDto {
  /** Positivo = acréscimo; negativo = desconto; zero = remove. */
  @IsNumber({ maxDecimalPlaces: 2 }) @Min(-1e7) @Max(1e7) amount: number;
  @ValidateIf((o) => o.amount !== 0) @IsString() @Length(3, 80, { message: 'Informe o motivo do ajuste (até 80 letras)' }) reason?: string;
}

export class ReasonDto {
  @IsString() @Length(3, 300, { message: 'Informe o motivo' }) reason: string;
}

export class CloseCycleDto {
  /** Total que a pessoa conferiu na tela; se o cálculo mudou desde então, o fechamento é recusado. */
  @IsNumber() expectedTotal: number;
}

export class SendSlipsDto {
  @IsOptional() @IsArray() @ArrayMaxSize(5000) @IsUUID('all', { each: true }) lineIds?: string[];
  /** Envia de novo para quem já recebeu. */
  @IsOptional() @IsBoolean() resend?: boolean;
}

export class SendManagersDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsUUID('all', { each: true }) contactIds: string[];
}
