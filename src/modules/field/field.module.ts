import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CondominiumsModule } from '../condominiums/condominiums.module.js';
import { Meter } from '../meters/entities/meter.entity.js';
import { AiQueueService } from './ai-queue.service.js';
import { AiReaderService } from './ai-reader.service.js';
import { FieldReading } from './entities/field-reading.entity.js';
import { FieldController } from './field.controller.js';
import { PublicSelfReadingController, SelfReadingController } from './self-reading.controller.js';
import { SelfReadingService } from './self-reading.service.js';
import { FieldService } from './field.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([FieldReading, Meter]), CondominiumsModule],
  controllers: [FieldController, SelfReadingController, PublicSelfReadingController],
  providers: [FieldService, AiReaderService, AiQueueService, SelfReadingService],
  exports: [SelfReadingService],
})
export class FieldModule {}
