import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsOptional } from 'class-validator';
import type { Request } from 'express';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { clientIp } from '../../common/utils/client-ip.js';
import { Audit } from '../audit/audit.decorator.js';
import { ForgotPasswordDto, ResetPasswordDto, ResetTokenDto } from '../auth/dto/auth.dto.js';
import { MinRole, UserRole } from '../auth/roles.js';
import { PasswordResetService } from './password-reset.service.js';

const hostOf = (req: Request) => String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();

@ApiTags('Login')
@Controller('auth')
export class PasswordResetController {
  constructor(private readonly svc: PasswordResetService) {}

  /** Envia o link por e-mail, se houver cadastro. A resposta é sempre a mesma. */
  @Post('forgot')
  @HttpCode(200)
  forgot(@Body() dto: ForgotPasswordDto, @Req() req: Request) {
    return this.svc.request(dto.email, hostOf(req), clientIp(req));
  }

  @Post('reset/check')
  @HttpCode(200)
  check(@Body() dto: ResetTokenDto, @Req() req: Request) {
    return this.svc.check(dto.token, clientIp(req));
  }

  @Post('reset')
  @HttpCode(200)
  reset(@Body() dto: ResetPasswordDto, @Req() req: Request) {
    return this.svc.reset(dto.token, dto.password, clientIp(req));
  }
}

export class ResetLinkDto {
  @ApiPropertyOptional({ description: 'Enviar também por e-mail para o usuário' })
  @IsOptional()
  @IsBoolean()
  send?: boolean;
}

@ApiTags('Gestão: Usuários')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@MinRole(UserRole.ADMIN)
@Controller('admin/users')
export class UserResetLinkController {
  constructor(private readonly svc: PasswordResetService) {}

  /** Link de uso único (24 h) para o usuário criar a senha, útil também sem servidor de e-mail. */
  @Audit('Gerou link para criar nova senha', { entity: 'user' })
  @Post(':id/reset-link')
  link(@Param('id', ParseUUIDPipe) id: string, @Body() dto: ResetLinkDto, @Req() req: Request) {
    return this.svc.adminLink(id, hostOf(req), !!dto.send);
  }
}
