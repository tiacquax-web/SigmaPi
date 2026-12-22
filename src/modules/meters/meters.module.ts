import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DevicesModule } from '../devices/devices.module.js';
import { ReadingsModule } from '../readings/readings.module.js';
import { Meter } from './entities/meter.entity.js';
import { MeterReplacementsService } from './meter-replacements.service.js';
import { MetersController } from './meters.controller.js';
import { MetersService } from './meters.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Meter]), ReadingsModule, DevicesModule],
  controllers: [MetersController],
  providers: [MetersService, MeterReplacementsService],
  exports: [MetersService, MeterReplacementsService],
})
export class MetersModule {}
