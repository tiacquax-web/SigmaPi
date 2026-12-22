import { Module } from '@nestjs/common';
import { ProvidersModule } from '../providers/providers.module.js';
import { StorageController } from './storage.controller.js';
import { StorageService } from './storage.service.js';

@Module({
  imports: [ProvidersModule],
  controllers: [StorageController],
  providers: [StorageService],
})
export class StorageModule {}
