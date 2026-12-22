import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsEmail, IsIn, IsInt, IsOptional, IsString, Length, Matches, MaxLength, ValidateNested } from 'class-validator';
import { SMTP_PORTS } from '../mail-host.js';
import type { MailMode } from '../mail-settings.entity.js';

export class SmtpDto {
  @ApiProperty({ example: 'smtp.suaempresa.com.br' })
  @Matches(/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/i, { message: 'Servidor inválido: use um endereço como smtp.suaempresa.com.br' })
  host: string;

  @ApiProperty({ enum: SMTP_PORTS })
  @IsInt()
  @IsIn(SMTP_PORTS, { message: `Porta deve ser uma destas: ${SMTP_PORTS.join(', ')}` })
  port: number;

  @ApiProperty() @IsString() @Length(1, 254, { message: 'Informe o usuário' }) user: string;

  @ApiPropertyOptional({ description: 'Vazio mantém a senha salva' }) @IsOptional() @IsString() @MaxLength(500) password?: string;

  @ApiProperty() @IsEmail({}, { message: 'E-mail do remetente inválido' }) @MaxLength(254) from: string;
}

export class UpdateMailDto {
  @ApiProperty({ enum: ['platform', 'domain', 'smtp'] })
  @IsIn(['platform', 'domain', 'smtp'])
  mode: MailMode;

  @ApiPropertyOptional({ type: () => SmtpDto, description: 'Obrigatório no modo smtp' })
  @IsOptional()
  @ValidateNested()
  @Type(() => SmtpDto)
  smtp?: SmtpDto;
}

export class MailDomainDto {
  @ApiProperty({ example: 'avisos@suaempresa.com.br' })
  @IsEmail({}, { message: 'E-mail do remetente inválido' })
  @MaxLength(254)
  from: string;
}

export class ProviderKeyDto {
  @ApiProperty() @IsString() @Matches(/^re_[A-Za-z0-9_]{10,200}$/, { message: 'A chave começa com re_' }) apiKey: string;
}
