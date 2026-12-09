import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DevicesModule } from '../devices/devices.module.js';
import { AlertEvaluatorService } from './alert-evaluator.service.js';
import { AlertNotifierService } from './alert-notifier.service.js';
import { AlertsController } from './alerts.controller.js';
import { AlertsService } from './alerts.service.js';
import { AlertRule } from './entities/alert-rule.entity.js';
import { Alert } from './entities/alert.entity.js';

@Module({
  imports: [TypeOrmModule.forFeature([AlertRule, Alert]), DevicesModule],
  controllers: [AlertsController],
  providers: [AlertsService, AlertEvaluatorService, AlertNotifierService],
  exports: [AlertsService],
})
export class AlertsModule {}
