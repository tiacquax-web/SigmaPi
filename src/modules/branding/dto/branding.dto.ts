import { applyDecorators } from '@nestjs/common';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEmail, IsOptional, IsString, Matches, MaxLength, ValidateIf, ValidateNested } from 'class-validator';

/** Campo vazio ('') apaga o valor salvo. */
export const Filled = () => ValidateIf((_o, v) => v !== '' && v !== null && v !== undefined);

const Text = (max: number, description?: string) => applyDecorators(ApiPropertyOptional({ description }), Filled(), IsString(), MaxLength(max));

export const LogoField = () =>
  applyDecorators(
    ApiPropertyOptional({ description: 'URL https ou data URL (até ~300 KB). Use PNG ou JPG para aparecer em e-mails e PDFs' }),
    Filled(),
    IsString(),
    MaxLength(400_000),
    Matches(/^(https:\/\/|data:image\/(png|jpeg|svg\+xml|webp);base64,)/, { message: 'Logo deve ser uma URL https ou uma imagem' }),
  );

export const ColorField = () =>
  applyDecorators(ApiPropertyOptional({ example: '#2f80ed' }), Filled(), Matches(/^#[0-9a-fA-F]{6}$/, { message: 'Cor no formato #RRGGBB' }));

/** Dados cadastrais e contatos. */
export class OrgProfileDto {
  @Text(200, 'Razão social') legalName?: string;
  @Text(30, 'CNPJ') document?: string;
  @ApiPropertyOptional() @Filled() @IsEmail({}, { message: 'E-mail inválido' }) email?: string;
  @Text(40) phone?: string;
  @Text(40) whatsapp?: string;
  @Text(200) website?: string;
  @Text(300) address?: string;
  @Text(120) city?: string;
  @ApiPropertyOptional({ example: 'SP' }) @Filled() @Matches(/^[A-Za-z]{2}$/, { message: 'UF com 2 letras' }) state?: string;
  @Text(12, 'CEP') zipCode?: string;
}

export class CondoBrandingDto {
  @Text(80, 'Nome exibido') displayName?: string;
  @LogoField() logoUrl?: string;
  /** Ícone quadrado do aplicativo no celular (padrão: o logo). */
  @LogoField() iconUrl?: string;
  @ColorField() primaryColor?: string;
  @ColorField() secondaryColor?: string;
  @Text(80, 'Nome do remetente dos e-mails') emailFromName?: string;
  @Text(300, 'Rodapé dos documentos e e-mails') footerText?: string;
}

export class UpdateCondoBrandingDto {
  @ApiPropertyOptional({ type: () => CondoBrandingDto }) @IsOptional() @ValidateNested() @Type(() => CondoBrandingDto) branding?: CondoBrandingDto;
  @ApiPropertyOptional({ type: () => OrgProfileDto }) @IsOptional() @ValidateNested() @Type(() => OrgProfileDto) profile?: OrgProfileDto;
}
