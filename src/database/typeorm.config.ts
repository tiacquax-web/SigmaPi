import { DataSourceOptions } from 'typeorm';
import { AlertRule } from '../modules/alerts/entities/alert-rule.entity.js';
import { Alert } from '../modules/alerts/entities/alert.entity.js';
import { User } from '../modules/auth/entities/user.entity.js';
import { ApiKey } from '../modules/api-keys/entities/api-key.entity.js';
import { Device } from '../modules/devices/entities/device.entity.js';
import { Meter } from '../modules/meters/entities/meter.entity.js';
import { WebhookSubscription } from '../modules/outbound-webhooks/entities/webhook-subscription.entity.js';
import { ProviderConnection } from '../modules/providers/entities/provider-connection.entity.js';
import { Reading } from '../modules/readings/entities/reading.entity.js';
import { Reservoir } from '../modules/reservoirs/entities/reservoir.entity.js';
import { InitialSchema1765280000000 } from './migrations/1765280000000-InitialSchema.js';
import { BatchAndProviderAlarms1765290000000 } from './migrations/1765290000000-BatchAndProviderAlarms.js';
import { Users1765400000000 } from './migrations/1765400000000-Users.js';
import { CondoCustomization1765600000000 } from './migrations/1765600000000-CondoCustomization.js';
import { Condominiums1765500000000 } from './migrations/1765500000000-Condominiums.js';
import { CondoContact } from '../modules/condominiums/entities/condo-contact.entity.js';
import { Condominium } from '../modules/condominiums/entities/condominium.entity.js';
import { Unit } from '../modules/condominiums/entities/unit.entity.js';
import { NotificationLog } from '../modules/notifications/log/notification-log.entity.js';
import { Tenant } from '../modules/tenants/tenant.entity.js';
import { Tenants1765700000000 } from './migrations/1765700000000-Tenants.js';
import { ProviderPolling1765800000000 } from './migrations/1765800000000-ProviderPolling.js';
import { ReservoirSettings1765950000000 } from './migrations/1765950000000-ReservoirSettings.js';
import { ContactAlertTopics1766000000000 } from './migrations/1766000000000-ContactAlertTopics.js';
import { LeadOperation1766200000000 } from './migrations/1766200000000-LeadOperation.js';
import { Leads1766100000000 } from './migrations/1766100000000-Leads.js';
import { Lead } from '../modules/leads/lead.entity.js';
import { DevicePatterns1766300000000 } from './migrations/1766300000000-DevicePatterns.js';
import { DevicePattern } from '../modules/patterns/device-pattern.entity.js';
import { ReadingsReceivedAt1766400000000 } from './migrations/1766400000000-ReadingsReceivedAt.js';
import { CondoMeterUtility1766500000000 } from './migrations/1766500000000-CondoMeterUtility.js';
import { EastSideGas1766600000000 } from './migrations/1766600000000-EastSideGas.js';
import { FieldReadings1766712210000 } from './migrations/1766712210000-FieldReadings.js';
import { FieldAi1766731370000 } from './migrations/1766731370000-FieldAi.js';
import { SelfReading1766738910000 } from './migrations/1766738910000-SelfReading.js';
import { FieldReading } from '../modules/field/entities/field-reading.entity.js';
import { MeterReplacements1766712400000 } from './migrations/1766712400000-MeterReplacements.js';
import { MeterReplacement } from '../modules/meters/entities/meter-replacement.entity.js';
import { Branding1766710000000 } from './migrations/1766710000000-Branding.js';
import { Billing1766755200000 } from './migrations/1766755200000-Billing.js';
import { BillingConfig, BillingCycle, BillingLine, BillingTariff, BillingTemplate, BillingUnitSettings } from '../modules/billing/entities/billing.entities.js';
import { PushSubscriptions1766735000000 } from './migrations/1766735000000-PushSubscriptions.js';
import { PushSubscription } from '../modules/mobile/push-subscription.entity.js';
import { UserAccess } from '../modules/auth/entities/user-access.entity.js';
import { UserAccess1766755000000 } from './migrations/1766755000000-UserAccess.js';
import { AuditLog1766755100000 } from './migrations/1766755100000-AuditLog.js';
import { MailSettings } from '../modules/mail/mail-settings.entity.js';
import { MailSettings1766768300000 } from './migrations/1766768300000-MailSettings.js';
import { ReadingRetention1766900000000 } from './migrations/1766900000000-ReadingRetention.js';
import { UnitResident } from '../modules/residents/unit-resident.entity.js';
import { Residents1766800000000 } from './migrations/1766800000000-Residents.js';
import { GrouplinkRetention1767000000000 } from './migrations/1767000000000-GrouplinkRetention.js';
import { IngestedFile } from '../modules/providers/entities/ingested-file.entity.js';

export interface DbEnv {
  host: string;
  port: number;
  user: string;
  password: string;
  name: string;
  synchronize: boolean;
  runMigrations: boolean;
}

/** Ao criar uma entidade ou migration nova, registre-a aqui. */
export const ENTITIES = [
  ProviderConnection,
  Device,
  Meter,
  Reservoir,
  Reading,
  AlertRule,
  Alert,
  ApiKey,
  WebhookSubscription,
  IngestedFile,
  User,
  UserAccess,
  Condominium,
  CondoContact,
  Unit,
  NotificationLog,
  Tenant,
  Lead,
  DevicePattern,
  BillingTariff,
  BillingConfig,
  BillingUnitSettings,
  BillingTemplate,
  BillingCycle,
  BillingLine,
  MeterReplacement,
  MailSettings,
  PushSubscription,
  FieldReading,
  UnitResident,
];
export const MIGRATIONS = [InitialSchema1765280000000, BatchAndProviderAlarms1765290000000, Users1765400000000, Condominiums1765500000000, CondoCustomization1765600000000, Tenants1765700000000, ProviderPolling1765800000000, ReservoirSettings1765950000000, ContactAlertTopics1766000000000, Leads1766100000000, LeadOperation1766200000000, DevicePatterns1766300000000, ReadingsReceivedAt1766400000000, CondoMeterUtility1766500000000, EastSideGas1766600000000, Branding1766710000000, FieldReadings1766712210000, MeterReplacements1766712400000, FieldAi1766731370000, PushSubscriptions1766735000000, SelfReading1766738910000, UserAccess1766755000000, AuditLog1766755100000, Billing1766755200000, MailSettings1766768300000, Residents1766800000000, ReadingRetention1766900000000, GrouplinkRetention1767000000000];

export function buildDataSourceOptions(db: DbEnv): DataSourceOptions {
  return {
    type: 'postgres',
    host: db.host,
    port: db.port,
    username: db.user,
    password: db.password,
    database: db.name,
    entities: ENTITIES,
    migrations: MIGRATIONS,
    synchronize: db.synchronize,
    migrationsRun: db.runMigrations,
    // Filtros opcionais (ex.: ?status=) chegam como undefined e devem ser ignorados.
    invalidWhereValuesBehavior: { undefined: 'ignore' },
  };
}
