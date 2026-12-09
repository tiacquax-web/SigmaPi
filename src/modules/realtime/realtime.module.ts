import { Module } from '@nestjs/common';
import { ApiKeysModule } from '../api-keys/api-keys.module.js';
import { CondominiumsModule } from '../condominiums/condominiums.module.js';
import { RealtimeGateway } from './realtime.gateway.js';

@Module({
  imports: [ApiKeysModule, CondominiumsModule],
  providers: [RealtimeGateway],
})
export class RealtimeModule {}
