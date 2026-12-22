import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsBoolean, IsEmail, IsInt, IsOptional, IsString, Length, Matches, MaxLength, Min, MinLength, ValidateIf, ValidateNested } from 'class-validator';

/** Campo vazio ('') apaga o valor salvo. */
const filled = ValidateIf((_o, v) => v !== '' && v !== null && v !== undefined);

export class TenantBrandingDto {
  @ApiPropertyOptional() @filled @IsString() @MaxLength(80) productName?: string;

  @ApiPropertyOptional({ description: 'URL https ou data URL (até ~300 KB)' })
  @filled
  @IsString()
  @MaxLength(400_000)
  @Matches(/^(https:\/\/|data:image\/(png|jpeg|svg\+xml|webp);base64,)/, { message: 'Logo deve ser uma URL https ou uma imagem' })
  logoUrl?: string;

  @ApiPropertyOptional({ description: 'Ícone quadrado do aplicativo: URL https ou data URL (até ~300 KB)' })
  @filled
  @IsString()
  @MaxLength(400_000)
  @Matches(/^(https:\/\/|data:image\/(png|jpeg|svg\+xml|webp);base64,)/, { message: 'Ícone deve ser uma URL https ou uma imagem' })
  iconUrl?: string;

  @ApiPropertyOptional({ example: '#2f80ed' })
  @filled
  @Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Cor no formato #RRGGBB' })
  primaryColor?: string;

  @ApiPropertyOptional() @filled @IsString() @MaxLength(80) emailFromName?: string;
  @ApiPropertyOptional() @filled @IsEmail({}, { message: 'E-mail do remetente inválido' }) emailFrom?: string;
  @ApiPropertyOptional() @filled @IsEmail({}, { message: 'E-mail de suporte inválido' }) supportEmail?: string;
  @ApiPropertyOptional({ description: 'Mostrar "powered by SigmaPi" (padrão: não)' }) @IsOptional() @IsBoolean() showPoweredBy?: boolean;
}

export class TenantLimitsDto {
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) maxMeters?: number | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) maxCondominiums?: number | null;
  @ApiPropertyOptional() @IsOptional() @ValidateIf((_o, v) => v !== null) @IsInt() @Min(0) maxUsers?: number | null;
}

/** O que a própria empresa pode mudar. */
export class UpdateOwnTenantDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(2, 150) name?: string;

  @ApiPropertyOptional({ type: () => TenantBrandingDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TenantBrandingDto)
  branding?: TenantBrandingDto;
}

export class CreateTenantDto {
  @ApiProperty({ example: 'Hidro Gestão' }) @IsString() @Length(2, 150) name: string;

  @ApiProperty({ example: 'hidrogestao', description: 'Identificador curto (letras minúsculas, números e hífen)' })
  @Matches(/^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/, { message: 'Use letras minúsculas, números e hífen' })
  slug: string;

  @ApiProperty() @IsString() @Length(2, 150) adminName: string;
  @ApiProperty() @IsEmail() adminEmail: string;
  @ApiProperty() @IsString() @MinLength(8) adminPassword: string;

  @ApiPropertyOptional({ type: () => TenantBrandingDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TenantBrandingDto)
  branding?: TenantBrandingDto;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @Matches(/^[a-z0-9.-]+\.[a-z]{2,}$/, { each: true, message: 'Domínio inválido' })
  domains?: string[];

  @ApiPropertyOptional({ type: () => TenantLimitsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TenantLimitsDto)
  limits?: TenantLimitsDto;

  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
}

/** O que a plataforma pode mudar numa empresa. */
export class UpdateTenantDto extends PartialType(UpdateOwnTenantDto) {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() active?: boolean;

  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @Matches(/^[a-z0-9.-]+\.[a-z]{2,}$/, { each: true, message: 'Domínio inválido' })
  domains?: string[];

  @ApiPropertyOptional({ type: () => TenantLimitsDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => TenantLimitsDto)
  limits?: TenantLimitsDto;

  @ApiPropertyOptional() @IsOptional() @IsString() notes?: string;
}
