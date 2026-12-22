import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CondominiumsModule } from '../condominiums/condominiums.module.js';
import { Meter } from '../meters/entities/meter.entity.js';
import { FieldReading } from './entities/field-reading.entity.js';
import { FieldController } from './field.controller.js';
import { FieldService } from './field.service.js';

@Module({
  imports: [TypeOrmModule.forFeature([FieldReading, Meter]), CondominiumsModule],
  controllers: [FieldController],
  providers: [FieldService],
})
export class FieldModule {}
