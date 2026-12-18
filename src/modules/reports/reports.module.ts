import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Meter } from '../meters/entities/meter.entity.js';
import { Reservoir } from '../reservoirs/entities/reservoir.entity.js';
import { CompareService } from './compare.service.js';
import { ConsumptionService } from './consumption.service.js';
import { ReportsController } from './reports.controller.js';
import { ReportsService } from './reports.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Meter, Reservoir])],
  controllers: [ReportsController],
  providers: [ReportsService, ConsumptionService, CompareService],
  exports: [ReportsService, ConsumptionService],
})
export class ReportsModule {}
