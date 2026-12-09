import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Meter } from '../meters/entities/meter.entity.js';
import { ReportsModule } from '../reports/reports.module.js';
import { Reservoir } from '../reservoirs/entities/reservoir.entity.js';
import { InsightsController } from './insights.controller.js';
import { InsightsService } from './insights.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Meter, Reservoir]), ReportsModule],
  controllers: [InsightsController],
  providers: [InsightsService],
  exports: [InsightsService],
})
export class InsightsModule {}
