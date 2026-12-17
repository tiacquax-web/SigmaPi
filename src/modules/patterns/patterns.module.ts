import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AlertsModule } from '../alerts/alerts.module.js';
import { CondominiumsModule } from '../condominiums/condominiums.module.js';
import { DevicePattern } from './device-pattern.entity.js';
import { PatternsController } from './patterns.controller.js';
import { PatternsService } from './patterns.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([DevicePattern]), AlertsModule, CondominiumsModule],
  controllers: [PatternsController],
  providers: [PatternsService],
  exports: [PatternsService],
})
export class PatternsModule {}
