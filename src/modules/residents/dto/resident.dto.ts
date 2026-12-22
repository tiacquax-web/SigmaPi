import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsInt, IsNumber, IsOptional, IsString, Length, Matches, Max, MaxLength, Min, ValidateIf } from 'class-validator';
import { RESIDENT_UTILITIES, type ResidentUtility } from '../unit-resident.entity.js';

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const filled = (k: string) => ValidateIf((o) => o[k] !== undefined && o[k] !== null && o[k] !== '');

export class InviteResidentDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(150) name?: string;
  @ApiPropertyOptional({ description: 'Vazio: a pessoa informa ao abrir o convite.' }) @filled('email') @IsEmail({}, { message: 'E-mail inválido' }) @MaxLength(200) email?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(30) phone?: string;
  @ApiPropertyOptional({ example: '2026-01-31', description: 'Mora na unidade desde. O morador só vê o que aconteceu a partir deste dia.' })
  @filled('since') @Matches(DAY, { message: 'Data inválida' }) since?: string;
  @ApiPropertyOptional({ description: 'Encerra, neste mesmo dia, o acesso de quem mora hoje na unidade.' }) @IsOptional() @IsBoolean() replaceCurrent?: boolean;
  @ApiPropertyOptional({ description: 'Enviar o convite por e-mail' }) @IsOptional() @IsBoolean() send?: boolean;
}

export class InviteAllDto {
  @ApiPropertyOptional({ example: '2026-01-31' }) @filled('since') @Matches(DAY, { message: 'Data inválida' }) since?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() send?: boolean;
}

export class SendInviteDto {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() send?: boolean;
}

export class EndResidentDto {
  @ApiProperty({ example: '2026-01-31', description: 'Último dia na unidade' }) @Matches(DAY, { message: 'Data inválida' }) lastDay: string;
}

export class InviteTokenDto {
  @ApiProperty() @IsString() @Length(20, 200) token: string;
}

export class AcceptInviteDto extends InviteTokenDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(150) name?: string;
  @ApiPropertyOptional() @filled('email') @IsEmail({}, { message: 'E-mail inválido' }) @MaxLength(200) email?: string;
  @ApiProperty({ minLength: 8 }) @IsString() @Length(1, 200) password: string;
}

export class GoalDto {
  @ApiProperty({ enum: RESIDENT_UTILITIES }) @IsIn(RESIDENT_UTILITIES) utility: ResidentUtility;
  @ApiProperty({ nullable: true, description: 'Meta por ciclo, na unidade do medidor. null apaga.' })
  @ValidateIf((o) => o.value !== null) @IsNumber({}, { message: 'Meta inválida' }) @Min(0.001, { message: 'A meta precisa ser maior que zero' }) @Max(1_000_000) value: number | null;
}

export class CycleQueryDto {
  @ApiPropertyOptional({ description: 'Ciclos atrás (0 = o atual)' }) @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(60) ciclo?: number;
}
