import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CondominiumsModule } from '../condominiums/condominiums.module.js';
import { NotificationLogModule } from '../notifications/log/notification-log.module.js';
import { AppIconService } from './app-icon.service.js';
import { AppInstallController } from './app-install.controller.js';
import { PushSubscription } from './push-subscription.entity.js';
import { PushController } from './push.controller.js';
import { PushService } from './push.service.js';

/** Painel no celular: aplicativo instalável com a marca da empresa e avisos com o painel fechado. */
@Module({
  imports: [TypeOrmModule.forFeature([PushSubscription]), CondominiumsModule, NotificationLogModule],
  controllers: [AppInstallController, PushController],
  providers: [AppIconService, PushService],
  exports: [PushService],
})
export class MobileModule {}
