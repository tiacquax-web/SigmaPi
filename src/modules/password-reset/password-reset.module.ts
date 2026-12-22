import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../auth/entities/user.entity.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { PasswordResetController, UserResetLinkController } from './password-reset.controller.js';
import { PasswordResetService } from './password-reset.service.js';

/** Fora do AuthModule porque depende dos e-mails, que dependem dos condomínios, que dependem do login. */
@Module({
  imports: [TypeOrmModule.forFeature([User]), NotificationsModule],
  controllers: [PasswordResetController, UserResetLinkController],
  providers: [PasswordResetService],
})
export class PasswordResetModule {}
