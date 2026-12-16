import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { Lead } from './lead.entity.js';
import { PlatformLeadsController, PublicLeadsController } from './leads.controller.js';
import { LeadsService } from './leads.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Lead]), NotificationsModule],
  controllers: [PublicLeadsController, PlatformLeadsController],
  providers: [LeadsService],
})
export class LeadsModule {}
