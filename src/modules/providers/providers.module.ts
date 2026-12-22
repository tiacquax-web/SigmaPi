import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DevicesModule } from '../devices/devices.module.js';
import { ReadingsModule } from '../readings/readings.module.js';
import { GroupLinkAdapter } from './adapters/grouplink.adapter.js';
import { MetamAdapter } from './adapters/metam.adapter.js';
import { TimAdapter } from './adapters/tim.adapter.js';
import { AcquaxAdapter } from './adapters/acquax.adapter.js';
import { GenericAdapter } from './adapters/generic.adapter.js';
import { ConnectorsController } from './connectors.controller.js';
import { InboxService } from './inbox.service.js';
import { AcquaxExportService } from './acquax/acquax-export.service.js';
import { ProviderConnection } from './entities/provider-connection.entity.js';
import { IngestedFile } from './entities/ingested-file.entity.js';
import { BatchImportService } from './batch/batch-import.service.js';
import { MqttIngestService } from './mqtt/mqtt-ingest.service.js';
import { AlertsModule } from '../alerts/alerts.module.js';
import { ReservoirsModule } from '../reservoirs/reservoirs.module.js';
import { PROVIDER_ADAPTERS, ProviderAdapter } from './provider-adapter.interface.js';
import { ProviderRegistry } from './provider-registry.service.js';
import { ProviderWebhooksController } from './provider-webhooks.controller.js';
import { ProvidersController } from './providers.controller.js';
import { ProvidersService } from './providers.service.js';
import { SyncService } from './sync.service.js';
import { ProviderAlarmsService } from './provider-alarms.service.js';
import { MetamActionsController } from './metam-actions.controller.js';
import { MetamActionsService } from './metam-actions.service.js';
import { LiveController } from './live.controller.js';
import { LiveService } from './live.service.js';

/** Para adicionar um provedor: crie o adaptador em ./adapters e inclua-o aqui. */
const ADAPTERS = [GroupLinkAdapter, TimAdapter, MetamAdapter, AcquaxAdapter, GenericAdapter];

@Module({
  imports: [TypeOrmModule.forFeature([ProviderConnection, IngestedFile]), DevicesModule, ReadingsModule, AlertsModule, ReservoirsModule],
  controllers: [ProvidersController, ProviderWebhooksController, MetamActionsController, LiveController, ConnectorsController],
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
    ProviderAlarmsService,
    MetamActionsService,
    BatchImportService,
    MqttIngestService,
    LiveService,
    AcquaxExportService,
    InboxService,
  ],
  exports: [ProvidersService, ProviderRegistry],
})
export class ProvidersModule {}
