import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ApiKeysModule } from '../api-keys/api-keys.module.js';
import { CondominiumsModule } from '../condominiums/condominiums.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { BillingApiController } from './billing-api.controller.js';
import { BillingDocumentsService } from './billing-documents.service.js';
import { BillingController } from './billing.controller.js';
import { BillingService } from './billing.service.js';
import { BillingConfig, BillingCycle, BillingLine, BillingTariff, BillingTemplate, BillingUnitSettings } from './entities/billing.entities.js';

@Module({
  imports: [TypeOrmModule.forFeature([BillingTariff, BillingConfig, BillingUnitSettings, BillingTemplate, BillingCycle, BillingLine]), CondominiumsModule, NotificationsModule, ApiKeysModule],
  controllers: [BillingController, BillingApiController],
  providers: [BillingService, BillingDocumentsService],
  exports: [BillingService, BillingDocumentsService],
})
export class BillingModule {}
