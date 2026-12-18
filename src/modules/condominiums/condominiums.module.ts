import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Meter } from '../meters/entities/meter.entity.js';
import { ReportsModule } from '../reports/reports.module.js';
import { Reservoir } from '../reservoirs/entities/reservoir.entity.js';
import { ReservoirsModule } from '../reservoirs/reservoirs.module.js';
import { CondoContextService } from './condo-context.service.js';
import { CondominiumsController } from './condominiums.controller.js';
import { CondominiumsService } from './condominiums.service.js';
import { MeterAssignService } from './meter-assign.service.js';
import { CondoContact } from './entities/condo-contact.entity.js';
import { Condominium } from './entities/condominium.entity.js';
import { Unit } from './entities/unit.entity.js';

@Module({
  imports: [TypeOrmModule.forFeature([Condominium, CondoContact, Unit, Meter, Reservoir]), ReportsModule, ReservoirsModule],
  controllers: [CondominiumsController],
  providers: [CondominiumsService, CondoContextService, MeterAssignService],
  exports: [CondominiumsService, CondoContextService],
})
export class CondominiumsModule {}
