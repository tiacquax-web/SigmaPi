import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CondominiumsModule } from '../condominiums/condominiums.module.js';
import { Condominium } from '../condominiums/entities/condominium.entity.js';
import { InsightsModule } from '../insights/insights.module.js';
import { ReservoirsModule } from '../reservoirs/reservoirs.module.js';
import { NotificationLogModule } from './log/notification-log.module.js';
import { MailerService } from './mailer.service.js';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Condominium]), NotificationLogModule, CondominiumsModule, InsightsModule, ReservoirsModule],
  controllers: [NotificationsController],
  providers: [MailerService, NotificationsService],
  exports: [NotificationsService, MailerService],
})
export class NotificationsModule {}
