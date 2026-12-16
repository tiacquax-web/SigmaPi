import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Condominium } from '../condominiums/entities/condominium.entity.js';
import { Unit } from '../condominiums/entities/unit.entity.js';
import { Meter } from '../meters/entities/meter.entity.js';
import { ReportsModule } from '../reports/reports.module.js';
import { Reservoir } from '../reservoirs/entities/reservoir.entity.js';
import { InsightsController } from './insights.controller.js';
import { AnalysisService } from './analysis.service.js';
import { InsightsService } from './insights.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Meter, Reservoir, Condominium, Unit]), ReportsModule],
  controllers: [InsightsController],
  providers: [InsightsService, AnalysisService],
  exports: [InsightsService],
})
export class InsightsModule {}
