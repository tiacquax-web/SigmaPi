import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DevicesModule } from '../devices/devices.module.js';
import { Reading } from './entities/reading.entity.js';
import { IngestionService } from './ingestion.service.js';
import { FleetReadingsController, ReadingsController } from './readings.controller.js';
import { ReadingsService } from './readings.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([Reading]), DevicesModule],
  controllers: [ReadingsController, FleetReadingsController],
  providers: [IngestionService, ReadingsService],
  exports: [IngestionService, ReadingsService],
})
export class ReadingsModule {}
