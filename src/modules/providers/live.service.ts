import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { HttpProviderSettings } from './adapters/http-provider.adapter.js';
import { BatchImportService } from './batch/batch-import.service.js';
import { MqttIngestService } from './mqtt/mqtt-ingest.service.js';
import { ProviderRegistry } from './provider-registry.service.js';
import { ProvidersService } from './providers.service.js';
import { SyncService } from './sync.service.js';

export interface LiveFeedItem {
  time: Date;
  receivedAt: Date;
  deviceId: string;
  deviceName: string;
  externalId: string;
  kind: string;
  metric: string;
  value: number;
  unit: string | null;
  connectionId: string;
  connectionName: string;
  providerCode: string;
  meterName: string | null;
  unitLabel: string | null;
  condominiumName: string | null;
}

export type SourceMode = 'pull' | 'batch' | 'mqtt' | 'webhook';

export interface LiveSource {
  id: string;
  name: string;
  providerCode: string;
  providerName: string;
  enabled: boolean;
  modes: SourceMode[];
  lastSyncAt: Date | null;
  lastError: string | null;
  health: unknown;
  mqtt: { connected: boolean; messages: number; lastMessageAt: string | null; refusedTopics: string[] } | null;
  lastFileAt: Date | null;
  lastFileError: string | null;
  devices: number;
  devicesOnline: number;
  devicesOffline: number;
  lastReceivedAt: Date | null;
  lastReadingTime: Date | null;
  received1h: number;
  received24h: number;
  /** Resumo para a tela: recebendo, parado, com erro, desligado, aguardando. */
  state: 'receiving' | 'stale' | 'error' | 'disabled' | 'waiting';
}

export interface LiveDeviceLatest {
  deviceId: string;
  deviceName: string;
  externalId: string;
  kind: string;
  status: string;
  lastSeenAt: Date | null;
  connectionId: string;
  connectionName: string;
  providerCode: string;
  meterName: string | null;
  unitLabel: string | null;
  condominiumName: string | null;
  lastReceivedAt: Date | null;
  lastReadingTime: Date | null;
  metrics: { metric: string; value: number; unit: string | null; time: Date; receivedAt: Date }[];
}

export interface RefreshResult {
  connectionId: string;
  name: string;
  mode: SourceMode;
  ok: boolean;
  readings: number;
  message: string;
}

/** Fonte considerada parada se não recebe nada há mais que isto. */
const STALE_MS = 2 * 60 * 60_000;

/** Contexto do dispositivo (medidor, unidade, condomínio) usado no feed e na lista. */
const DEVICE_CONTEXT = `
  LEFT JOIN meters m ON m.device_id = d.id
  LEFT JOIN units u ON u.id = m.unit_id
  LEFT JOIN condominiums co ON co.id = u.condominium_id`;

/**
 * Painel "Ao vivo": o que está chegando agora de cada integração, a última leitura de cada
 * dispositivo e a situação de cada fonte (coleta, Batch, MQTT). As consultas em `readings`
 * (sem RLS) sempre passam pelos dispositivos visíveis da empresa.
 */
@Injectable()
export class LiveService {
  constructor(
    @InjectDataSource() private readonly db: DataSource,
    private readonly providers: ProvidersService,
    private readonly registry: ProviderRegistry,
    private readonly sync: SyncService,
    private readonly batch: BatchImportService,
    private readonly mqtt: MqttIngestService,
  ) {}

  /** Leituras na ordem em que chegaram ao SigmaPi (mais novas primeiro). */
  async feed(opts: { limit?: number; since?: Date; connectionId?: string; hours?: number }): Promise<LiveFeedItem[]> {
    const limit = Math.min(Math.max(opts.limit ?? 100, 1), 500);
    const hours = Math.min(Math.max(opts.hours ?? 24, 1), 24 * 30);
    const rows: Record<string, unknown>[] = await this.db.query(
      `SELECT r.time, r.received_at, r.device_id, r.metric, r.value, r.unit,
              d.name AS device_name, d.external_id, d.kind,
              c.id AS connection_id, c.name AS connection_name, c.provider_code,
              m.name AS meter_name, u.block, u.number, co.name AS condominium_name
         FROM readings r
         JOIN devices d ON d.id = r.device_id
         JOIN provider_connections c ON c.id = d.connection_id
         ${DEVICE_CONTEXT}
        WHERE r.received_at > now() - make_interval(hours => $1::int)
          AND ($2::timestamptz IS NULL OR r.received_at > $2)
          AND ($3::uuid IS NULL OR d.connection_id = $3)
        ORDER BY r.received_at DESC, r.time DESC
        LIMIT $4`,
      [hours, opts.since ?? null, opts.connectionId ?? null, limit],
    );
    return rows.map((r) => ({
      time: r.time as Date,
      receivedAt: r.received_at as Date,
      deviceId: r.device_id as string,
      deviceName: r.device_name as string,
      externalId: r.external_id as string,
      kind: r.kind as string,
      metric: r.metric as string,
      value: Number(r.value),
      unit: (r.unit as string | null) ?? null,
      connectionId: r.connection_id as string,
      connectionName: r.connection_name as string,
      providerCode: r.provider_code as string,
      meterName: (r.meter_name as string | null) ?? null,
      unitLabel: unitLabel(r.block as string | null, r.number as string | null),
      condominiumName: (r.condominium_name as string | null) ?? null,
    }));
  }

  /** Situação de cada integração da empresa. */
  async sources(): Promise<LiveSource[]> {
    const conns = await this.providers.findAll();
    if (!conns.length) return [];
    const stats: Record<string, unknown>[] = await this.db.query(
      `SELECT d.connection_id,
              count(*)::int AS devices,
              count(*) FILTER (WHERE d.status = 'online')::int AS online,
              count(*) FILTER (WHERE d.status = 'offline')::int AS offline
         FROM devices d GROUP BY d.connection_id`,
    );
    const recv: Record<string, unknown>[] = await this.db.query(
      `SELECT d.connection_id,
              max(r.received_at) AS last_received,
              max(r.time) AS last_time,
              count(*) FILTER (WHERE r.received_at > now() - interval '1 hour')::int AS h1,
              count(*)::int AS h24
         FROM readings r JOIN devices d ON d.id = r.device_id
        WHERE r.received_at > now() - interval '24 hours'
        GROUP BY d.connection_id`,
    );
    // Última leitura recebida de cada conexão, mesmo que tenha sido há mais de 24 h.
    const older: Record<string, unknown>[] = await this.db.query(
      `SELECT c.id AS connection_id, x.received_at, x.time
         FROM provider_connections c
         LEFT JOIN LATERAL (
           SELECT r.received_at, r.time FROM readings r
            WHERE r.device_id IN (SELECT id FROM devices WHERE connection_id = c.id)
            ORDER BY r.time DESC LIMIT 1
         ) x ON true`,
    );
    const files: Record<string, unknown>[] = await this.db.query(
      `SELECT DISTINCT ON (connection_id) connection_id, processed_at, error
         FROM ingested_files ORDER BY connection_id, processed_at DESC`,
    );
    const mqttById = new Map(this.mqtt.status().map((s) => [s.connectionId, s]));
    const by = <T extends Record<string, unknown>>(list: T[]) => new Map(list.map((r) => [r.connection_id as string, r]));
    const statsBy = by(stats);
    const recvBy = by(recv);
    const olderBy = by(older);
    const filesBy = by(files);

    // Integrações de saída (AcquaX Control) não são fonte de leituras.
    return conns.filter((c) => !(this.registry.has(c.providerCode) && this.registry.get(c.providerCode).capabilities.outbound)).map((c) => {
      const adapter = this.registry.has(c.providerCode) ? this.registry.get(c.providerCode) : null;
      const settings = (c.settings ?? {}) as Partial<HttpProviderSettings>;
      const modes: SourceMode[] = [];
      if (this.isPull(c)) modes.push('pull');
      if (adapter?.capabilities.batch && settings.batch?.driver) modes.push('batch');
      if (settings.mqtt) modes.push('mqtt');
      if (!modes.length) modes.push('webhook');
      const s = statsBy.get(c.id);
      const r = recvBy.get(c.id);
      const o = olderBy.get(c.id);
      const f = filesBy.get(c.id);
      const mq = mqttById.get(c.id) ?? null;
      const lastReceivedAt = ((r?.last_received ?? o?.received_at) as Date | null) ?? null;
      const lastReadingTime = ((r?.last_time ?? o?.time) as Date | null) ?? null;
      let state: LiveSource['state'];
      if (!c.enabled) state = 'disabled';
      else if (lastReceivedAt && Date.now() - new Date(lastReceivedAt).getTime() < STALE_MS) state = 'receiving';
      else if (c.lastError || (mq && !mq.connected) || f?.error) state = 'error';
      else if (lastReceivedAt) state = 'stale';
      else state = 'waiting';
      return {
        id: c.id,
        name: c.name,
        providerCode: c.providerCode,
        providerName: adapter?.displayName ?? c.providerCode,
        enabled: c.enabled,
        modes,
        lastSyncAt: c.lastSyncAt,
        lastError: c.lastError,
        health: c.health,
        mqtt: mq ? { connected: mq.connected, messages: mq.messages, lastMessageAt: mq.lastMessageAt, refusedTopics: mq.refusedTopics } : null,
        lastFileAt: (f?.processed_at as Date | null) ?? null,
        lastFileError: (f?.error as string | null) ?? null,
        devices: Number(s?.devices ?? 0),
        devicesOnline: Number(s?.online ?? 0),
        devicesOffline: Number(s?.offline ?? 0),
        lastReceivedAt,
        lastReadingTime,
        received1h: Number(r?.h1 ?? 0),
        received24h: Number(r?.h24 ?? 0),
        state,
      };
    });
  }

  /** Última leitura de cada métrica de cada dispositivo (últimos 90 dias), com o contexto do medidor. */
  async latest(connectionId?: string): Promise<LiveDeviceLatest[]> {
    const devices: Record<string, unknown>[] = await this.db.query(
      `SELECT d.id, d.name, d.external_id, d.kind, d.status, d.last_seen_at,
              c.id AS connection_id, c.name AS connection_name, c.provider_code,
              m.name AS meter_name, u.block, u.number, co.name AS condominium_name
         FROM devices d
         JOIN provider_connections c ON c.id = d.connection_id
         ${DEVICE_CONTEXT}
        WHERE ($1::uuid IS NULL OR d.connection_id = $1)
        ORDER BY d.last_seen_at DESC NULLS LAST, d.name`,
      [connectionId ?? null],
    );
    const readings: Record<string, unknown>[] = await this.db.query(
      `SELECT DISTINCT ON (r.device_id, r.metric) r.device_id, r.metric, r.value, r.unit, r.time, r.received_at
         FROM readings r
        WHERE r.device_id IN (SELECT id FROM devices WHERE $1::uuid IS NULL OR connection_id = $1)
          AND r.time > now() - interval '90 days'
        ORDER BY r.device_id, r.metric, r.time DESC`,
      [connectionId ?? null],
    );
    const byDevice = new Map<string, LiveDeviceLatest['metrics']>();
    for (const r of readings) {
      const id = r.device_id as string;
      if (!byDevice.has(id)) byDevice.set(id, []);
      byDevice.get(id)!.push({
        metric: r.metric as string,
        value: Number(r.value),
        unit: (r.unit as string | null) ?? null,
        time: r.time as Date,
        receivedAt: r.received_at as Date,
      });
    }
    return devices.map((d) => {
      const metrics = byDevice.get(d.id as string) ?? [];
      const newest = (k: 'time' | 'receivedAt') =>
        metrics.reduce<Date | null>((acc, m) => (!acc || new Date(m[k]) > new Date(acc) ? m[k] : acc), null);
      return {
        deviceId: d.id as string,
        deviceName: d.name as string,
        externalId: d.external_id as string,
        kind: d.kind as string,
        status: d.status as string,
        lastSeenAt: (d.last_seen_at as Date | null) ?? null,
        connectionId: d.connection_id as string,
        connectionName: d.connection_name as string,
        providerCode: d.provider_code as string,
        meterName: (d.meter_name as string | null) ?? null,
        unitLabel: unitLabel(d.block as string | null, d.number as string | null),
        condominiumName: (d.condominium_name as string | null) ?? null,
        lastReceivedAt: newest('receivedAt'),
        lastReadingTime: newest('time'),
        metrics,
      };
    });
  }

  /** A conexão busca dados por API (coleta própria do adaptador ou rota de leituras configurada). */
  private isPull(c: { providerCode: string; settings: Record<string, unknown> }): boolean {
    const adapter = this.registry.has(c.providerCode) ? this.registry.get(c.providerCode) : null;
    if (!adapter?.capabilities.pull) return false;
    if (adapter.shouldPull) return adapter.shouldPull({ connection: c as never, credentials: {}, settings: c.settings });
    if (adapter.collect) return true;
    const defaults = (adapter as { defaultSettings?: Partial<HttpProviderSettings> }).defaultSettings ?? {};
    return !!((c.settings as Partial<HttpProviderSettings>)?.readingsPath ?? defaults.readingsPath);
  }

  /**
   * "Puxar agora": roda já a coleta das integrações que buscam dados (API e Batch).
   * MQTT não precisa: as mensagens chegam sozinhas assim que o provedor envia.
   */
  async refresh(connectionId?: string): Promise<RefreshResult[]> {
    const conns = (await this.providers.findAll()).filter((c) => c.enabled && (!connectionId || c.id === connectionId));
    const out: RefreshResult[] = [];
    await Promise.all(
      conns.map(async (c) => {
        const adapter = this.registry.has(c.providerCode) ? this.registry.get(c.providerCode) : null;
        const settings = (c.settings ?? {}) as Partial<HttpProviderSettings>;
        if (this.isPull(c)) {
          try {
            const s = await this.sync.syncById(c.id);
            out.push({ connectionId: c.id, name: c.name, mode: 'pull', ok: true, readings: s.readings, message: `${s.readings} leitura(s) nova(s)` });
          } catch (err) {
            out.push({ connectionId: c.id, name: c.name, mode: 'pull', ok: false, readings: 0, message: errMsg(err) });
          }
        }
        if (adapter?.capabilities.batch && settings.batch?.driver) {
          try {
            const b = await this.batch.runById(c.id);
            out.push({
              connectionId: c.id,
              name: c.name,
              mode: 'batch',
              ok: !b.errors.length,
              readings: b.readingsInserted,
              message: b.errors.length
                ? b.errors.join('; ').slice(0, 500)
                : `${b.filesProcessed} arquivo(s) novo(s), ${b.readingsInserted} leitura(s) nova(s)`,
            });
          } catch (err) {
            out.push({ connectionId: c.id, name: c.name, mode: 'batch', ok: false, readings: 0, message: errMsg(err) });
          }
        }
        if (settings.mqtt) {
          const mq = this.mqtt.status().find((s) => s.connectionId === c.id);
          out.push({
            connectionId: c.id,
            name: c.name,
            mode: 'mqtt',
            ok: !!mq?.connected,
            readings: 0,
            message: mq?.connected
              ? 'MQTT conectado: as leituras chegam sozinhas quando o provedor envia'
              : 'MQTT desconectado do broker (veja a tela de Integrações)',
          });
        }
      }),
    );
    return out;
  }
}

function unitLabel(block: string | null, number: string | null): string | null {
  if (!number) return null;
  return block ? `${block} · ${number}` : number;
}

function errMsg(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).slice(0, 500);
}
