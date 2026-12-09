import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DevicesModule } from '../devices/devices.module.js';
import { ReadingsModule } from '../readings/readings.module.js';
import { Reservoir } from './entities/reservoir.entity.js';
import { ReservoirsController } from './reservoirs.controller.js';
import { ReservoirsService } from './reservoirs.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Reservoir]), ReadingsModule, DevicesModule],
  controllers: [ReservoirsController],
  providers: [ReservoirsService],
  exports: [ReservoirsService],
})
export class ReservoirsModule {}
