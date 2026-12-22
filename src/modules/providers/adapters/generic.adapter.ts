import { Injectable, Logger } from '@nestjs/common';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { assertPublicHost } from '../../../common/utils/safe-http.js';
import {
  BatchParseResult,
  CollectCursor,
  CollectResult,
  ConnectionTestReport,
  NormalizedDevice,
  NormalizedReading,
  ProviderAdapter,
  ProviderContext,
  WebhookParseResult,
  WebhookRequest,
} from '../provider-adapter.interface.js';
import { GenericClient, parseBody, RequestLimitReached, Vars } from './generic/generic-client.js';
import { expandRecords, mapGeneric, MapResult, readField } from './generic/generic-mapper.js';
import { GenericSettings, MIN_POLL_MINUTES, parseGenericSettings } from './generic/generic-settings.js';

const MAX_REQUESTS = 300;
const HOUR = 3_600_000;
const NOT_MAPPED = 'Falta dizer o que é cada campo no mapeamento da conexão';

export const GENERIC_CODE = 'generico';

/**
 * Conector configurável: liga uma marca ou sistema novo pelo painel, sem programar. Os dados podem
 * vir pela API do fornecedor, por webhook, MQTT, arquivos num bucket ou planilha, sempre com o
 * mesmo mapeamento de campos (ver generic/generic-settings.ts).
 */
@Injectable()
export class GenericAdapter implements ProviderAdapter {
  readonly code = GENERIC_CODE;
  readonly displayName = 'Outra marca ou sistema (configurável)';
  readonly capabilities = { pull: true, webhook: true, batch: true, mqtt: true };
  readonly defaultSettings = {};
  private readonly logger = new Logger(GenericAdapter.name);

  settings(ctx: ProviderContext): GenericSettings {
    return ctx.settings as unknown as GenericSettings;
  }

  async prepareSettings(input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const s = parseGenericSettings(input);
    // O cliente MQTT não passa pela trava de rede interna usada nas chamadas HTTP.
    if (s.mqtt) await assertPublicHost(new URL(s.mqtt.url).hostname);
    return s as unknown as Record<string, unknown>;
  }

  shouldPull(ctx: ProviderContext): boolean {
    return !!this.settings(ctx).generic?.http;
  }

  pollIntervalMinutes(ctx: ProviderContext): number {
    return Math.max(MIN_POLL_MINUTES, this.settings(ctx).limits?.pollIntervalMinutes ?? 30);
  }

  client(ctx: ProviderContext, maxRequests = MAX_REQUESTS): GenericClient {
    const s = this.settings(ctx);
    if (!s.generic?.http || !s.baseUrl) throw new Error('Esta conexão não tem consulta de API configurada');
    return new GenericClient({
      connectionId: ctx.connection.id ?? 'nova',
      baseUrl: s.baseUrl,
      auth: s.generic.http.auth,
      credentials: ctx.credentials,
      timezone: s.generic.timezone,
      maxRequests,
      delayMs: 200,
    });
  }

  async testConnection(ctx: ProviderContext): Promise<ConnectionTestReport> {
    const s = this.settings(ctx);
    if (!s.generic?.http) {
      return { checks: ['Nada foi testado pela API: os dados desta conexão chegam por webhook, MQTT, arquivos ou planilha'] };
    }
    const payload = await this.fetchSample(ctx);
    const map = s.generic.map;
    if (!map) return { checks: ['A API respondeu', NOT_MAPPED] };
    const r = this.convert(ctx, payload.data, { deviceId: payload.deviceId });
    const checks = ['A API respondeu', `${r.records} registro(s), ${r.readings.length} leitura(s) reconhecida(s) de ${r.devices.length} medidor(es)`];
    return { checks: [...checks, ...r.warnings.slice(0, 2)] };
  }

  /** Primeira resposta da consulta de leituras, para testar e para mapear os campos na tela. */
  async fetchSample(ctx: ProviderContext): Promise<{ data: unknown; deviceId?: string }> {
    const http = this.settings(ctx).generic.http;
    if (!http) throw new Error('Preencha a consulta da API para buscar um exemplo');
    const client = this.client(ctx, 5);
    const now = new Date();
    const vars: Vars = {
      inicio: new Date(now.getTime() - http.initialBackfillHours * HOUR),
      fim: now,
      dia: new Date(now.getTime() - 24 * HOUR),
      pagina: 1,
      deslocamento: 0,
      cursor: '',
    };
    let deviceId: string | undefined;
    if (this.perDevice(ctx)) {
      deviceId = http.deviceIds?.[0];
      if (!deviceId && http.devices) deviceId = this.mapDeviceList(await client.call(http.devices, vars), http.devices)[0]?.externalId;
      if (!deviceId) throw new Error('A consulta de dispositivos não trouxe nenhum medidor');
      vars.dispositivo = deviceId;
    }
    return { data: await client.call(http.readings, vars), deviceId };
  }

  async listDevices(): Promise<NormalizedDevice[]> {
    return [];
  }

  async fetchReadings(): Promise<NormalizedReading[]> {
    return [];
  }

  async collect(ctx: ProviderContext, cursor: CollectCursor): Promise<CollectResult> {
    const s = this.settings(ctx);
    const http = s.generic.http;
    if (!http) return { devices: [], readings: [], alarms: [] };
    const map = s.generic.map;
    if (!map) throw new Error(NOT_MAPPED);
    const client = this.client(ctx);
    const now = new Date();
    const warnings = new Set<string>();
    const devices = new Map<string, NormalizedDevice>();
    const readings: NormalizedReading[] = [];
    const alarms: CollectResult['alarms'] = [];
    let rows = 0;
    const count = (payload: unknown) => expandRecords(payload, map.list).length;

    let from = cursor.since
      ? new Date(Math.min(cursor.since.getTime(), now.getTime()) - http.overlapMinutes * 60_000)
      : new Date(now.getTime() - http.initialBackfillHours * HOUR);
    // Depois de uma parada longa, volta no máximo 31 dias.
    from = new Date(Math.max(from.getTime(), now.getTime() - 31 * 24 * HOUR));

    let ids: (string | undefined)[] = [undefined];
    if (http.devices) {
      const list: NormalizedDevice[] = [];
      for await (const payload of client.pages(http.devices, { inicio: from, fim: now, dia: now }, (p) => expandRecords(p, http.devices!.list).length)) {
        list.push(...this.mapDeviceList(payload, http.devices));
      }
      for (const d of list) devices.set(d.externalId, d);
    }
    if (this.perDevice(ctx)) {
      const all = [...new Set([...(http.deviceIds ?? []), ...devices.keys()])];
      const perRound = MAX_REQUESTS - 50;
      ids = all;
      if (all.length > perRound) {
        // Mais medidores que chamadas por rodada: reveza, e cada um volta o suficiente para não perder nada.
        const rounds = Math.ceil(all.length / perRound);
        const every = this.pollIntervalMinutes(ctx) * 60_000;
        const turn = Math.floor(now.getTime() / every) % rounds;
        ids = all.slice(turn * perRound, (turn + 1) * perRound);
        from = new Date(Math.min(from.getTime(), now.getTime() - (rounds + 1) * every - http.overlapMinutes * 60_000));
        warnings.add(`${all.length} medidores consultados um a um: cada rodada busca ${perRound}, em revezamento`);
      }
    }

    const days = /\{\{\s*dia\b/i.test(http.readings.path + (http.readings.body ?? '')) ? daysBetween(from, now) : [now];
    try {
      for (const id of ids) {
        for (const dia of days) {
          const vars: Vars = { inicio: from, fim: now, dia, dispositivo: id };
          for await (const payload of client.pages(http.readings, vars, count)) {
            const r = this.convert(ctx, payload, { deviceId: id });
            rows += r.records;
            for (const d of r.devices) devices.set(d.externalId, { ...devices.get(d.externalId), ...definedOnly(d) });
            readings.push(...r.readings);
            alarms.push(...r.alarms);
            // Medidor sem leitura nova no período é normal quando a consulta é um a um.
            if (r.records || ids.length === 1) for (const w of r.warnings) if (warnings.size < 8) warnings.add(w);
          }
        }
      }
    } catch (err) {
      if (!(err instanceof RequestLimitReached)) throw err;
      warnings.add(`Limite de ${MAX_REQUESTS} chamadas por coleta atingido; aumente o intervalo ou reduza o período`);
    }

    const list = [...warnings];
    return {
      devices: [...devices.values()],
      readings,
      alarms,
      requests: client.requests,
      warnings: list,
      health: {
        status: 'ok',
        checkedAt: now.toISOString(),
        collect: { at: now.toISOString(), requests: client.requests, rows, readings: readings.length, units: devices.size, note: list.length ? list.slice(0, 3).join('. ') : null },
      },
    };
  }

  verifyWebhook(ctx: ProviderContext, req: WebhookRequest): boolean {
    const secret = ctx.connection.webhookSecret;
    const w = this.settings(ctx).generic?.webhook;
    if (!secret) {
      this.logger.warn(`Webhook sem segredo configurado na conexão ${ctx.connection.id}: rejeitado`);
      return false;
    }
    if (w?.auth === 'url') return same(req.query?.token, secret);
    const header = req.headers[(w?.header ?? (w?.auth === 'hmac' ? 'x-signature' : 'x-webhook-token')).toLowerCase()];
    const provided = Array.isArray(header) ? header[0] : header;
    if (w?.auth === 'hmac') {
      if (!req.rawBody) return false;
      return same(provided?.replace(/^sha256=/i, '').toLowerCase(), createHmac('sha256', secret).update(req.rawBody).digest('hex'));
    }
    return same(provided?.replace(/^Bearer\s+/i, ''), secret);
  }

  parseWebhook(ctx: ProviderContext, req: WebhookRequest): WebhookParseResult {
    return this.convert(ctx, req.body);
  }

  parseMqttMessage(ctx: ProviderContext, topic: string, payload: Buffer): WebhookParseResult {
    return this.convert(ctx, decodeMessage(payload), { topic });
  }

  parseBatchFile(ctx: ProviderContext, _file: string, rows: Record<string, unknown>[]): BatchParseResult {
    const r = this.convert(ctx, rows);
    return { kind: 'readings', devices: r.devices, readings: r.readings, alarms: r.alarms, warnings: r.warnings };
  }

  convert(ctx: Pick<ProviderContext, 'settings'>, payload: unknown, extra: { topic?: string; deviceId?: string } = {}): MapResult {
    const g = (ctx.settings as unknown as GenericSettings).generic;
    if (!g?.map) return { devices: [], readings: [], alarms: [], warnings: [NOT_MAPPED], records: 0 };
    return mapGeneric(payload, g.map, { timezone: g.timezone, ...extra });
  }

  private perDevice(ctx: ProviderContext): boolean {
    const r = this.settings(ctx).generic.http!.readings;
    return /\{\{\s*dispositivo/i.test(r.path + (r.body ?? ''));
  }

  private mapDeviceList(payload: unknown, d: { list: string; deviceId: string; deviceName?: string }): NormalizedDevice[] {
    return expandRecords(payload, d.list).flatMap((rec) => {
      const id = readField(rec, d.deviceId);
      if (id === undefined || id === null || typeof id === 'object' || String(id).trim() === '') return [];
      const name = readField(rec, d.deviceName);
      return [{ externalId: String(id).trim().slice(0, 200), name: name === undefined || name === null ? undefined : String(name).slice(0, 200) }];
    });
  }
}

/** Mensagem MQTT: JSON, CSV ou um valor solto ("1534.27"), lido como `$valor`. */
export function decodeMessage(payload: Buffer): unknown {
  const text = payload.toString('utf8');
  try {
    return parseBody(text);
  } catch {
    return text.trim();
  }
}

function same(provided: unknown, expected: string): boolean {
  if (typeof provided !== 'string' || !provided) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

const definedOnly = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

function daysBetween(from: Date, to: Date): Date[] {
  const out: Date[] = [];
  for (let t = from.getTime(); t < to.getTime(); t += 24 * HOUR) out.push(new Date(t));
  return [...out, to];
}
