import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsEmail, IsEnum, IsOptional, IsString, IsUUID, Length, ValidateIf } from 'class-validator';
import { UserRole } from '../roles.js';

export class LoginDto {
  @ApiProperty({ example: 'operacao@empresa.com.br' })
  @IsEmail()
  email: string;

  @ApiProperty()
  @IsString()
  @Length(1, 200)
  password: string;
}

export class SetupDto {
  @ApiProperty({ example: 'Ana Souza' })
  @IsString()
  @Length(2, 150)
  name: string;

  @ApiProperty()
  @IsEmail()
  email: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @Length(8, 200)
  password: string;
}

export class CreateUserDto extends SetupDto {
  @ApiPropertyOptional({ enum: UserRole, default: UserRole.VIEWER })
  @IsOptional()
  @IsEnum(UserRole)
  role?: UserRole;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  active?: boolean;

  @ApiPropertyOptional({ type: [String], description: 'Condomínios liberados (síndico: um; administradora: vários). null = a empresa inteira.' })
  @IsOptional()
  @ValidateIf((o) => o.condominiumIds !== null)
  @IsArray()
  @ArrayNotEmpty({ message: 'Escolha ao menos um condomínio' })
  @ArrayMaxSize(2000)
  @IsUUID(undefined, { each: true })
  condominiumIds?: string[] | null;

  @ApiPropertyOptional({ deprecated: true, description: 'Um condomínio só. Prefira condominiumIds.' })
  @IsOptional()
  @ValidateIf((o) => o.condominiumId !== null)
  @IsUUID()
  condominiumId?: string | null;
}

export class UpdateUserDto extends PartialType(CreateUserDto) {}

export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  currentPassword: string;

  @ApiProperty({ minLength: 8 })
  @IsString()
  @Length(8, 200)
  newPassword: string;
}

export class ForgotPasswordDto {
  @ApiProperty({ example: 'operacao@empresa.com.br' })
  @IsEmail({}, { message: 'E-mail inválido' })
  email: string;
}

export class ResetTokenDto {
  @ApiProperty()
  @IsString()
  @Length(20, 200)
  token: string;
}

export class ResetPasswordDto extends ResetTokenDto {
  @ApiProperty({ minLength: 8 })
  @IsString()
  @Length(8, 200, { message: 'A senha precisa ter ao menos 8 caracteres' })
  password: string;
}
