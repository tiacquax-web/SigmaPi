import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { NotificationLog } from './notification-log.entity.js';
import { NotificationLogService } from './notification-log.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([NotificationLog])],
  providers: [NotificationLogService],
  exports: [NotificationLogService],
})
export class NotificationLogModule {}
