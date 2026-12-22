import { Body, Controller, Delete, Get, HttpCode, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { AdminKeyGuard } from '../../common/guards/admin-key.guard.js';
import { MinRole, UserRole } from '../auth/roles.js';
import { MailDomainDto, ProviderKeyDto, UpdateMailDto } from './dto/mail.dto.js';
import { MailSettingsService } from './mail-settings.service.js';

/** Por onde saem os e-mails da empresa. O teste de envio é POST /admin/notifications/test-email. */
@ApiTags('Gestão: E-mail de envio')
@ApiBearerAuth()
@UseGuards(AdminKeyGuard)
@MinRole(UserRole.ADMIN)
@Controller('admin/mail')
export class MailController {
  constructor(private readonly mail: MailSettingsService) {}

  @Get()
  view() {
    return this.mail.view();
  }

  @Put()
  update(@Body() dto: UpdateMailDto) {
    return this.mail.update(dto);
  }

  @Put('domain')
  setDomain(@Body() dto: MailDomainDto) {
    return this.mail.setDomain(dto.from);
  }

  @Post('domain/check')
  @HttpCode(200)
  checkDomain() {
    return this.mail.checkDomain();
  }

  @Delete('domain')
  removeDomain() {
    return this.mail.removeDomain();
  }

  /** Só a administração da plataforma. */
  @Put('provider')
  setProvider(@Body() dto: ProviderKeyDto) {
    return this.mail.setProviderKey(dto.apiKey);
  }
}
