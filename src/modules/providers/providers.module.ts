import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DevicesModule } from '../devices/devices.module.js';
import { ReadingsModule } from '../readings/readings.module.js';
import { GroupLinkAdapter } from './adapters/grouplink.adapter.js';
import { MetamAdapter } from './adapters/metam.adapter.js';
import { TimAdapter } from './adapters/tim.adapter.js';
import { ProviderConnection } from './entities/provider-connection.entity.js';
import { PROVIDER_ADAPTERS, ProviderAdapter } from './provider-adapter.interface.js';
import { ProviderRegistry } from './provider-registry.service.js';
import { ProviderWebhooksController } from './provider-webhooks.controller.js';
import { ProvidersController } from './providers.controller.js';
import { ProvidersService } from './providers.service.js';
import { SyncService } from './sync.service.js';

/** Para adicionar um provedor: crie o adaptador em ./adapters e inclua-o aqui. */
const ADAPTERS = [GroupLinkAdapter, TimAdapter, MetamAdapter];

@Module({
  imports: [TypeOrmModule.forFeature([ProviderConnection]), DevicesModule, ReadingsModule],
  controllers: [ProvidersController, ProviderWebhooksController],
  providers: [
    ...ADAPTERS,
    {
      provide: PROVIDER_ADAPTERS,
      useFactory: (...adapters: ProviderAdapter[]) => adapters,
      inject: ADAPTERS,
    },
    ProviderRegistry,
    ProvidersService,
    SyncService,
  ],
  exports: [ProvidersService, ProviderRegistry],
})
export class ProvidersModule {}
