import { Injectable, Logger, OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import { Interval } from '@nestjs/schedule';
import { Events } from '../../../common/events.js';
import { runWithTenant } from '../../../common/tenancy/tenant-context.js';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import mqtt, { MqttClient } from 'mqtt';
import { DevicesService } from '../../devices/devices.service.js';
import { IngestionService } from '../../readings/ingestion.service.js';
import { HttpProviderSettings, MqttSettings } from '../adapters/http-provider.adapter.js';
import { ProviderConnection } from '../entities/provider-connection.entity.js';
import { decodeMessage } from '../adapters/generic.adapter.js';
import { InboxService } from '../inbox.service.js';
import { ProviderAlarmsService } from '../provider-alarms.service.js';
import { ProviderRegistry } from '../provider-registry.service.js';
import { ProvidersService } from '../providers.service.js';

interface Subscription {
  fingerprint: string;
  client: MqttClient;
  clientId: string;
  clean: boolean;
  messages: number;
  lastMessageAt: Date | null;
  lastTopic: string | null;
  connectedAt: Date | null;
  subscribedAt: Date | null;
  /** Resposta do broker à assinatura (SUBACK): QoS concedido por tópico; 128 = recusado. */
  suback: { topic: string; qos: number }[];
  refusedTopics: string[];
  reconnects: number;
}

/**
 * Integração MQTT: mantém uma conexão com o broker de cada conexão que tenha
 * `settings.mqtt` e envia as mensagens para a ingestão. Reconecta sozinho e
 * reavalia as conexões a cada minuto (criadas, alteradas ou desabilitadas).
 * Credenciais em `credentials`: mqttUsername, mqttPassword e, se o broker exigir
 * certificado, mqttCa / mqttCert / mqttKey (PEM). O certificado também pode ficar em
 * arquivos no servidor (MQTT_CERTS_DIR, ver `settings.mqtt.tlsFiles`), que têm prioridade.
 */
@Injectable()
export class MqttIngestService implements OnApplicationBootstrap, OnApplicationShutdown {
  private readonly logger = new Logger(MqttIngestService.name);
  private readonly subs = new Map<string, Subscription>();

  constructor(
    private readonly providers: ProvidersService,
    private readonly registry: ProviderRegistry,
    private readonly devices: DevicesService,
    private readonly ingestion: IngestionService,
    private readonly alarms: ProviderAlarmsService,
    private readonly inbox: InboxService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    await this.refresh();
  }

  async onApplicationShutdown(): Promise<void> {
    await Promise.all([...this.subs.values()].map((s) => s.client.endAsync()));
    this.subs.clear();
  }

  status() {
    return [...this.subs.entries()].map(([connectionId, s]) => ({
      connectionId,
      connected: s.client.connected,
      clientId: s.clientId,
      cleanSession: s.clean,
      messages: s.messages,
      lastMessageAt: s.lastMessageAt?.toISOString() ?? null,
      lastTopic: s.lastTopic,
      connectedAt: s.connectedAt?.toISOString() ?? null,
      subscribedAt: s.subscribedAt?.toISOString() ?? null,
      suback: s.suback,
      refusedTopics: s.refusedTopics,
      reconnects: s.reconnects,
    }));
  }

  @OnEvent(Events.CONNECTION_CHANGED, { async: true })
  async onConnectionChanged(): Promise<void> {
    await this.refresh();
  }

  @Interval(60_000)
  async refresh(): Promise<void> {
    let connections: ProviderConnection[] = [];
    try {
      connections = await this.providers.listEnabledWithSecrets();
    } catch (err) {
      this.logger.warn(`Não foi possível listar conexões MQTT: ${err}`);
      return;
    }
    const wanted = new Map<string, { conn: ProviderConnection; mqtt: MqttSettings }>();
    for (const conn of connections) {
      const adapter = this.registry.has(conn.providerCode) ? this.registry.get(conn.providerCode) : null;
      const cfg = (conn.settings as Partial<HttpProviderSettings>).mqtt;
      if (adapter?.capabilities.mqtt && adapter.parseMqttMessage && cfg?.url && cfg.topics?.length) {
        wanted.set(conn.id, { conn, mqtt: cfg });
      }
    }
    for (const [id, sub] of this.subs) {
      const w = wanted.get(id);
      if (!w || this.fingerprint(w.conn, w.mqtt) !== sub.fingerprint) {
        await sub.client.endAsync().catch(() => undefined);
        this.subs.delete(id);
      }
    }
    for (const [id, w] of wanted) {
      if (!this.subs.has(id)) this.connect(w.conn, w.mqtt);
    }
  }

  private fingerprint(conn: ProviderConnection, cfg: MqttSettings): string {
    const tls = this.tlsFromFiles(conn, cfg);
    const tlsHash = createHash('sha256').update(JSON.stringify(tls)).digest('hex');
    // Sem updatedAt: ele muda a cada sincronização (markSync), o que derrubava e refazia a conexão a cada minuto.
    return JSON.stringify([cfg, conn.credentials?.mqttUsername, conn.credentials?.mqttPassword, tlsHash, (conn.settings as { generic?: unknown }).generic]);
  }

  /** Lê o certificado do cliente da pasta MQTT_CERTS_DIR (troca de certificado reconecta sozinho). */
  tlsFromFiles(conn: Pick<ProviderConnection, 'providerCode'>, cfg: MqttSettings): { key?: string; cert?: string; ca?: string } {
    const dir = process.env.MQTT_CERTS_DIR || '/run/sigmapi/mqtt';
    const code = conn.providerCode;
    const names = { key: `${code}.key`, cert: `${code}.crt`, ca: `${code}-ca.crt`, ...(cfg.tlsFiles ?? {}) };
    const out: { key?: string; cert?: string; ca?: string } = {};
    for (const k of ['key', 'cert', 'ca'] as const) {
      const name = names[k];
      if (!name) continue;
      const file = join(dir, basename(name)); // só nomes de arquivo: nada fora da pasta
      try {
        if (existsSync(file)) out[k] = readFileSync(file, 'utf8');
      } catch (err) {
        this.logger.warn(`MQTT: não foi possível ler ${file}: ${err}`);
      }
    }
    return out;
  }

  private connect(conn: ProviderConnection, cfg0: MqttSettings): void {
    // Tópico exato: sem espaços nem barras sobrando nas pontas.
    const cfg = { ...cfg0, topics: cfg0.topics.map((t) => t.trim().replace(/^\/+|\/+$/g, '')).filter(Boolean) };
    const c = conn.credentials ?? {};
    const tls = this.tlsFromFiles(conn, cfg);
    // clientId fixo (o broker guarda a sessão por ele); só uma conexão por clientId fica de pé.
    const clientId = cfg.clientId || (cfg.clientIdFromUsername && c.mqttUsername ? c.mqttUsername : `sigmapi-${conn.id.slice(0, 8)}`);
    const clean = mqttCleanSession(conn.providerCode, cfg);
    const client = mqtt.connect(cfg.url, {
      clientId,
      username: c.mqttUsername,
      password: c.mqttPassword,
      ca: tls.ca ?? c.mqttCa,
      cert: tls.cert ?? c.mqttCert,
      key: tls.key ?? c.mqttKey,
      reconnectPeriod: 5000,
      connectTimeout: 15000,
      clean,
    });
    const sub: Subscription = {
      fingerprint: this.fingerprint(conn, cfg0),
      client,
      clientId,
      clean,
      messages: 0,
      lastMessageAt: null,
      lastTopic: null,
      connectedAt: null,
      subscribedAt: null,
      suback: [],
      refusedTopics: [],
      reconnects: 0,
    };
    const adapter = this.registry.get(conn.providerCode);
    const ctx = this.providers.buildContext(conn);

    client.on('connect', (connack) => {
      if (sub.connectedAt) sub.reconnects++;
      sub.connectedAt = new Date();
      this.logger.log(`MQTT conectado: ${conn.name} (clientId ${clientId}, clean ${clean}, sessão anterior ${connack?.sessionPresent ? 'sim' : 'não'})`);
      client.subscribe(cfg.topics, { qos: cfg.qos ?? 1 }, (err, granted) => {
        if (err) {
          this.logger.error(`MQTT ${conn.name}: falha ao assinar ${cfg.topics.join(', ')}: ${err.message}`);
          return;
        }
        sub.subscribedAt = new Date();
        sub.suback = (granted ?? []).map((g) => ({ topic: g.topic, qos: g.qos }));
        this.logger.log(`MQTT ${conn.name}: SUBACK ${sub.suback.map((g) => `${g.topic}=${g.qos}`).join(', ')}`);
        // O broker responde 128 para o tópico que o certificado/usuário não pode assinar.
        const refused = sub.suback.filter((g) => g.qos === 128).map((g) => g.topic);
        sub.refusedTopics = refused;
        if (refused.length) {
          const msg = `MQTT: o broker recusou a assinatura de ${refused.join(', ')} (confira o tópico com o provedor)`;
          this.logger.warn(`${conn.name}: ${msg}`);
          void runWithTenant(conn.tenantId, () => this.providers.markSync(conn.id, { lastError: msg }));
        }
      });
      void runWithTenant(conn.tenantId, () => this.providers.markSync(conn.id, { lastError: null }));
    });
    client.on('error', (err) => {
      this.logger.warn(`MQTT ${conn.name}: ${err.message}`);
      const msg = mqttErrorHint(err.message, { key: !!(tls.key ?? c.mqttKey), cert: !!(tls.cert ?? c.mqttCert) }, conn.providerCode);
      void runWithTenant(conn.tenantId, () => this.providers.markSync(conn.id, { lastError: `MQTT: ${msg}`.slice(0, 2000) }));
    });
    client.on('message', (topic, payload) => {
      sub.messages++;
      sub.lastMessageAt = new Date();
      sub.lastTopic = topic;
      void runWithTenant(conn.tenantId, async () => {
        try {
          const { devices, readings, alarms, warnings } = adapter.parseMqttMessage!(ctx, topic, payload);
          this.inbox.record(conn.id, { source: 'mqtt', topic, payload: decodeMessage(payload), readings: readings.length, warnings: warnings ?? [] });
          await this.devices.upsertFromProvider(conn.id, devices);
          await this.ingestion.ingest(conn.id, readings);
          if (alarms?.length) await this.alarms.ingest(conn.id, alarms);
        } catch (err) {
          this.logger.warn(`MQTT ${conn.name}: mensagem não processada (${topic}): ${err}`);
        }
      });
    });

    this.subs.set(conn.id, sub);
  }
}

/** Traduz os erros de TLS mais comuns para o que precisa ser feito no servidor. */
export function mqttErrorHint(message: string, has: { key: boolean; cert: boolean }, providerCode: string): string {
  if (/certificate required|alert number 116/i.test(message)) {
    const missing = [!has.cert && `${providerCode}.crt`, !has.key && `${providerCode}.key`].filter(Boolean).join(' e ');
    return missing
      ? `o broker exige o certificado do cliente e falta ${missing} em /opt/sigmapi/mqtt. Rode deploy/mqtt-certificado.sh certificado no servidor. (${message})`
      : `o broker exige o certificado do cliente e recusou o que foi enviado. Confira se é o certificado assinado pelo provedor. (${message})`;
  }
  if (/unknown ca|alert number 48/i.test(message)) return `o broker não reconheceu quem assinou o certificado do cliente. (${message})`;
  return message;
}

/** Sessão persistente (clean = false) por padrão na GroupLink, que pede isso para guardar as mensagens. */
export function mqttCleanSession(providerCode: string, cfg: Pick<MqttSettings, 'clean'>): boolean {
  return cfg.clean ?? providerCode !== 'grouplink';
}
