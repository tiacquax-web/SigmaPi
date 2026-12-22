import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../auth/entities/user.entity.js';
import { BillingModule } from '../billing/billing.module.js';
import { CondominiumsModule } from '../condominiums/condominiums.module.js';
import { FieldModule } from '../field/field.module.js';
import { MobileModule } from '../mobile/mobile.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { GoalNotifierService } from './goal-notifier.service.js';
import { PortalService } from './portal.service.js';
import { PortalController, ResidentInviteController, ResidentsController } from './residents.controller.js';
import { ResidentsService } from './residents.service.js';
import { UnitResident } from './unit-resident.entity.js';

/** Moradores das unidades (convite, início e fim do acesso) e a área do morador no celular. */
@Module({
  imports: [TypeOrmModule.forFeature([UnitResident, User]), BillingModule, CondominiumsModule, FieldModule, MobileModule, NotificationsModule, ReportsModule],
  controllers: [ResidentsController, ResidentInviteController, PortalController],
  providers: [ResidentsService, PortalService, GoalNotifierService],
})
export class ResidentsModule {}
