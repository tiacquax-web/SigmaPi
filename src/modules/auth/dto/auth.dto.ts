import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsEmail, IsEnum, IsOptional, IsString, IsUUID, Length, ValidateIf } from 'class-validator';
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

  @ApiPropertyOptional({ description: 'Restringe o usuário a um condomínio (síndico, administradora). Vazio = acesso a tudo.' })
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
