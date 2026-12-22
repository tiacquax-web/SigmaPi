import { Module } from '@nestjs/common';
import { AlertsModule } from '../alerts/alerts.module.js';
import { ApiKeysModule } from '../api-keys/api-keys.module.js';
import { DevicesModule } from '../devices/devices.module.js';
import { InsightsModule } from '../insights/insights.module.js';
import { MetersModule } from '../meters/meters.module.js';
import { ReadingsModule } from '../readings/readings.module.js';
import { ReportsModule } from '../reports/reports.module.js';
import { ReservoirsModule } from '../reservoirs/reservoirs.module.js';
import { PatternsModule } from '../patterns/patterns.module.js';
import { CondominiumsModule } from '../condominiums/condominiums.module.js';
import { PublicCondominiumsController } from './public-condominiums.controller.js';
import { PublicApiController } from './public-api.controller.js';

@Module({
  imports: [
    ApiKeysModule,
    DevicesModule,
    MetersModule,
    ReservoirsModule,
    ReadingsModule,
    AlertsModule,
    ReportsModule,
    InsightsModule,
    PatternsModule,
    CondominiumsModule,
  ],
  controllers: [PublicApiController, PublicCondominiumsController],
})
export class PublicApiModule {}
