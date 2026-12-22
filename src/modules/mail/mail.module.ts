import { Global, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MailController } from './mail.controller.js';
import { MailSettings } from './mail-settings.entity.js';
import { MailSettingsService } from './mail-settings.service.js';

/** Global: o MailerService pergunta aqui por onde enviar. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([MailSettings])],
  controllers: [MailController],
  providers: [MailSettingsService],
  exports: [MailSettingsService],
})
export class MailModule {}
