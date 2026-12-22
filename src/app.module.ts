import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { EventEmitterModule } from '@nestjs/event-emitter';
import { ScheduleModule } from '@nestjs/schedule';
import { TypeOrmModule } from '@nestjs/typeorm';
import configuration from './config/configuration.js';
import { buildDataSourceOptions, DbEnv } from './database/typeorm.config.js';
import { AlertsModule } from './modules/alerts/alerts.module.js';
import { BillingModule } from './modules/billing/billing.module.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { ApiKeysModule } from './modules/api-keys/api-keys.module.js';
import { BrandingModule } from './modules/branding/branding.module.js';
import { CondominiumsModule } from './modules/condominiums/condominiums.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { DevicesModule } from './modules/devices/devices.module.js';
import { FieldModule } from './modules/field/field.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { InsightsModule } from './modules/insights/insights.module.js';
import { LeadsModule } from './modules/leads/leads.module.js';
import { MobileModule } from './modules/mobile/mobile.module.js';
import { MailModule } from './modules/mail/mail.module.js';
import { MetersModule } from './modules/meters/meters.module.js';
import { OutboundWebhooksModule } from './modules/outbound-webhooks/outbound-webhooks.module.js';
import { ProvidersModule } from './modules/providers/providers.module.js';
import { PublicApiModule } from './modules/public-api/public-api.module.js';
import { ReadingsModule } from './modules/readings/readings.module.js';
import { RealtimeModule } from './modules/realtime/realtime.module.js';
import { ReportsModule } from './modules/reports/reports.module.js';
import { StorageModule } from './modules/storage/storage.module.js';
import { TenantsModule } from './modules/tenants/tenants.module.js';
import { ResidentsModule } from './modules/residents/residents.module.js';
import { ReservoirsModule } from './modules/reservoirs/reservoirs.module.js';
import { PasswordResetModule } from './modules/password-reset/password-reset.module.js';
import { PatternsModule } from './modules/patterns/patterns.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, load: [configuration] }),
    TypeOrmModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => buildDataSourceOptions(config.getOrThrow<DbEnv>('db')),
    }),
    EventEmitterModule.forRoot({ wildcard: false, maxListeners: 50 }),
    ScheduleModule.forRoot(),
    TenantsModule,
    BrandingModule,
    MailModule,
    AuthModule,
    AuditModule,
    HealthModule,
    ProvidersModule,
    DevicesModule,
    MetersModule,
    ReservoirsModule,
    ReadingsModule,
    AlertsModule,
    ReportsModule,
    InsightsModule,
    PatternsModule,
    ApiKeysModule,
    PublicApiModule,
    OutboundWebhooksModule,
    RealtimeModule,
    CondominiumsModule,
    NotificationsModule,
    BillingModule,
    PasswordResetModule,
    LeadsModule,
    FieldModule,
    MobileModule,
    StorageModule,
    ResidentsModule,
  ],
})
export class AppModule {}
