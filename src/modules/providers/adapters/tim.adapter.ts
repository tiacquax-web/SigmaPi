import { Injectable, Logger } from '@nestjs/common';
import { localDate, zonedMidnight } from '../../../common/utils/zoned.js';
import { APP_TIMEZONE } from '../../../common/utils/timezone.js';
import {
  CollectCursor,
  ConnectionTestReport,
  CollectResult,
  NormalizedDevice,
  NormalizedReading,
  ProviderAdapter,
  ProviderContext,
  ProviderHealth,
  WebhookParseResult,
  WebhookRequest,
} from '../provider-adapter.interface.js';
import { ProviderRateLimitError, RequestBudgetExceeded, SpcClient } from './tim/spc-client.js';
import { describePayload, getPath, listOf, mapAlarms, mapHealth, mapMeasurements, mapMqttMessage } from './tim/spc-mapper.js';
import { SPC_DEFAULTS, SpcSettings, resolveSpcSettings } from './tim/spc-settings.js';

const pad = (n: number) => String(n).padStart(2, '0');

/** Dias locais (AAAA-MM-DD) de `from` até `to`, inclusive. */
export function localDays(from: Date, to: Date, tz: string): string[] {
  const out: string[] = [];
  const end = localDate(to, tz);
  const endKey = `${end.y}-${pad(end.m)}-${pad(end.d)}`;
  let { y, m, d } = localDate(from, tz);
  for (let i = 0; i < 400; i++) {
    const dt = zonedMidnight(y, m, d, tz);
    const cur = localDate(new Date(dt.getTime() + 3 * 3600_000), tz); // normaliza viradas de mês
    const key = `${cur.y}-${pad(cur.m)}-${pad(cur.d)}`;
    out.push(key);
    if (key >= endKey) break;
    ({ y, m, d } = { y: cur.y, m: cur.m, d: cur.d + 1 });
  }
  return out;
}

/** A mesma unidade aparece em várias respostas, cada uma com parte dos dados: junta tudo. */
export function mergeDevices(list: NormalizedDevice[]): NormalizedDevice[] {
  const byId = new Map<string, NormalizedDevice>();
  for (const d of list) {
    const prev = byId.get(d.externalId);
    if (!prev) {
      byId.set(d.externalId, { ...d });
      continue;
    }
    if (d.name && d.name !== d.externalId) prev.name = d.name;
    if (d.location) {
      const merged = { ...(prev.location ?? {}) } as Record<string, unknown>;
      for (const [k, v] of Object.entries(d.location)) if (v !== undefined) merged[k] = v;
      prev.location = merged as NormalizedDevice['location'];
    }
    prev.metadata = { ...(prev.metadata ?? {}), ...(d.metadata ?? {}) };
  }
  return [...byId.values()];
}

/**
 * TIM · SPC Manager (Nouvenn). A TIM entrega os dados pela API REST da SPC Manager e o
 * SigmaPi consulta periodicamente (polling), SÓ CONSULTANDO, porque não há homologação.
 *
 * Rotas (POST, corpo { Parametro: { DataMedicao, CodInstalacao? } }):
 * - measurement-detail: todas as leituras do dia, de hora em hora (a mais recente é a consolidada);
 * - alarms: LimiteConsumo (diário/mensal) e FluxoReverso do dia.
 * O escopo (cliente, planta, bloco, instalação) é o da chave criada na SPC Manager; o filtro
 * por unidade consumidora (CodInstalacao) é aplicado aqui.
 */
@Injectable()
export class TimAdapter implements ProviderAdapter {
  readonly code = 'tim';
  readonly displayName = 'TIM · SPC Manager (Nouvenn)';
  readonly capabilities = { pull: true, webhook: false, mqtt: true };
  readonly defaultSettings = SPC_DEFAULTS;
  private readonly logger = new Logger(TimAdapter.name);

  settings(ctx: ProviderContext): SpcSettings {
    return resolveSpcSettings(ctx.settings);
  }

  pollIntervalMinutes(ctx: ProviderContext): number {
    return Math.max(1, this.settings(ctx).limits.pollIntervalMinutes);
  }

  private tz(s: SpcSettings) {
    return s.timezone || APP_TIMEZONE;
  }

  private days(s: SpcSettings, from: Date | null, now: Date): string[] {
    const earliest = new Date(now.getTime() - s.limits.maxCatchUpDays * 86400_000);
    const start = from ? (from < earliest ? earliest : from) : new Date(now.getTime() - s.limits.backfillDays * 86400_000);
    return localDays(start, now, this.tz(s));
  }

  /**
   * Uma consulta por dia com todas as unidades da chave; com até 3 unidades no filtro,
   * uma consulta por unidade (resposta menor e com a data da última comunicação).
   */
  private unitQueries(s: SpcSettings): (string | null)[] {
    const units = s.filters.units ?? [];
    return units.length && units.length <= 3 ? units : [null];
  }

  private params(s: SpcSettings, day: string, unit: string | null): Record<string, string> {
    return { [s.request.date]: day, ...(unit ? { [s.request.unit]: unit } : {}) };
  }

  async checkHealth(ctx: ProviderContext): Promise<ProviderHealth> {
    const s = this.settings(ctx);
    const now = new Date();
    if (!s.endpoints.health) return { status: 'unknown', checkedAt: now.toISOString(), message: 'Health check não configurado' };
    try {
      const { httpStatus, body } = await new SpcClient(s, ctx.credentials).health();
      return mapHealth(body, s, httpStatus, now);
    } catch (err) {
      if (err instanceof ProviderRateLimitError) throw err;
      return { status: 'down', checkedAt: now.toISOString(), message: err instanceof Error ? err.message : String(err) };
    }
  }

  /**
   * Teste de verdade: (1) consulta a leitura consolidada de hoje com a chave e exige a resposta
   * no formato da documentação (lista `Medicao`); (2) consulta o health check. Chave recusada,
   * URL errada (HTML/404) ou resposta fora do formato fazem o teste falhar com a causa.
   */
  async testConnection(ctx: ProviderContext): Promise<ConnectionTestReport> {
    const s = this.settings(ctx);
    const now = new Date();
    const tz = this.tz(s);
    const today = localDays(now, now, tz)[0];
    const client = new SpcClient(s, ctx.credentials);
    const body = await client.query(s.endpoints.latest || s.endpoints.detail, this.params(s, today, this.unitQueries(s)[0]));
    const m = mapMeasurements(body, s, tz, s.filters.units ?? []);
    const hasList = Array.isArray(body) || listOf(body, s.fields.list).length > 0 || Array.isArray(getPath(body, s.fields.list));
    if (!body || typeof body !== 'object' || (!hasList && !m.rows)) {
      throw new Error(`SPC Manager respondeu, mas fora do formato esperado (sem a lista "${s.fields.list}"). Confira a URL base. Resposta: ${describePayload(body)}`);
    }
    const withData = new Set(m.readings.map((r) => r.externalDeviceId)).size;
    const checks = [
      `Chave aceita pela SPC Manager (consulta de ${today})`,
      m.rows
        ? `${m.devices.length} unidade(s) consumidora(s)${m.filteredOut ? ` no filtro (${m.filteredOut} fora dele)` : ' no escopo da chave'}, ${withData} com leitura hoje`
        : `Nenhuma medição veio hoje: a chave não enxerga unidades consumidoras ou elas não tiveram telemetria. Resposta: ${describePayload(body)}`,
    ];
    let health: ProviderHealth | undefined;
    if (s.endpoints.health) {
      try {
        const h = await client.health();
        health = mapHealth(h.body, s, h.httpStatus, now);
        checks.push(`Health check: serviço ${health.status === 'ok' ? 'operando' : health.status === 'degraded' ? 'instável' : 'fora do ar'}`);
      } catch (err) {
        checks.push(`Health check falhou: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return {
      checks,
      ...(health ? { health } : {}),
      details: { units: m.devices.slice(0, 5).map((d) => ({ code: d.externalId, name: d.name })) },
    };
  }

  /** Tempo real: cada leitura nova publicada no broker MQTT da SPC Manager. */
  parseMqttMessage(ctx: ProviderContext, topic: string, payload: Buffer): WebhookParseResult {
    const s = this.settings(ctx);
    let body: unknown;
    try {
      body = JSON.parse(payload.toString('utf8'));
    } catch {
      this.logger.warn(`Mensagem MQTT da SPC Manager ignorada (não é JSON) no tópico ${topic}`);
      return { devices: [], readings: [] };
    }
    const r = mapMqttMessage(body, this.tz(s));
    const units = new Set(s.filters.units ?? []);
    if (!units.size) return r;
    return { devices: r.devices.filter((d) => units.has(d.externalId)), readings: r.readings.filter((x) => units.has(x.externalDeviceId)) };
  }

  async collect(ctx: ProviderContext, cursor: CollectCursor): Promise<CollectResult> {
    const s = this.settings(ctx);
    const tz = this.tz(s);
    const now = new Date();
    const client = new SpcClient(s, ctx.credentials);
    const result: CollectResult = { devices: [], readings: [], alarms: [], warnings: [] };
    const units = s.filters.units ?? [];
    let dataCallsOk = 0;

    const run = async (label: string, fn: () => Promise<void>) => {
      try {
        await fn();
      } catch (err) {
        if (err instanceof RequestBudgetExceeded) {
          result.warnings!.push(`${label}: limite de ${s.limits.maxRequestsPerRun} chamadas por coleta atingido; o restante vem na próxima`);
          return;
        }
        throw err;
      }
    };

    // 1) Saúde do serviço, quando houver rota própria (falha aqui não impede a coleta).
    if (s.endpoints.health) {
      await run('Saúde', async () => {
        try {
          const { httpStatus, body } = await client.health();
          result.health = mapHealth(body, s, httpStatus, now);
        } catch (err) {
          if (err instanceof ProviderRateLimitError || err instanceof RequestBudgetExceeded) throw err;
          result.health = { status: 'down', checkedAt: now.toISOString(), message: err instanceof Error ? err.message : String(err) };
        }
      });
    }

    // 2) Leituras do dia, de hora em hora: do dia da última leitura recebida até hoje (hoje é sempre relido).
    const stats = { rows: 0, skipped: 0, filteredOut: 0, seen: new Set<string>(), sample: '' as string, days: [] as string[] };
    const take = (body: unknown) => {
      const m = mapMeasurements(body, s, tz, units);
      dataCallsOk++;
      stats.rows += m.rows;
      stats.skipped += m.skipped;
      stats.filteredOut += m.filteredOut;
      m.seenUnits.forEach((u) => stats.seen.size < 10 && stats.seen.add(u));
      if (!m.rows && !stats.sample) stats.sample = describePayload(body);
      result.devices.push(...m.devices);
      result.readings.push(...m.readings);
    };
    if (s.endpoints.detail) {
      await run('Leituras', async () => {
        for (const day of this.days(s, cursor.since, now)) {
          stats.days.push(day);
          for (const unit of this.unitQueries(s)) take(await client.query(s.endpoints.detail, this.params(s, day, unit)));
        }
        // O detalhe veio sem nenhuma linha: tenta a leitura consolidada de hoje (outra rota da mesma API).
        if (!stats.rows && s.endpoints.latest && s.endpoints.latest !== s.endpoints.detail) {
          const today = localDays(now, now, tz)[0];
          for (const unit of this.unitQueries(s)) take(await client.query(s.endpoints.latest, this.params(s, today, unit)));
        }
      });
    }

    // 3) Alarmes do dia: dias desde a última coleta concluída.
    if (s.endpoints.alarms) {
      await run('Alarmes', async () => {
        for (const day of this.days(s, cursor.lastSyncAt, now)) {
          for (const unit of this.unitQueries(s)) {
            result.alarms.push(...mapAlarms(await client.query(s.endpoints.alarms, this.params(s, day, unit)), s, tz, units));
            dataCallsOk++;
          }
        }
      });
    }

    if (!result.health && dataCallsOk) {
      result.health = { status: 'ok', checkedAt: now.toISOString(), message: 'API respondendo às consultas' };
    }

    // Leituras no futuro (relógio do dispositivo errado) são descartadas.
    const limit = now.getTime() + 10 * 60_000;
    const beforeFuture = result.readings.length;
    result.readings = result.readings.filter((r) => r.time.getTime() <= limit);
    result.devices = mergeDevices(result.devices);
    result.requests = client.requestsMade;

    // Diagnóstico: quando nada entra, diz por quê (fica guardado na conexão e aparece no painel).
    let note: string | null = null;
    const period = stats.days.length ? stats.days.join(', ') : 'hoje';
    if (s.endpoints.detail && dataCallsOk && !stats.rows) {
      note = `A SPC Manager respondeu sem nenhuma medição (${period}). Confira se a chave tem unidades consumidoras no escopo. Formato da resposta: ${stats.sample || 'vazio'}`;
    } else if (stats.rows && stats.filteredOut === stats.rows) {
      note = `Vieram ${stats.rows} medições, mas nenhuma é de unidade do filtro da conexão (${units.join(', ')}). Códigos recebidos: ${[...stats.seen].join(', ')}`;
    } else if (stats.rows && !result.readings.length && stats.skipped) {
      note = `Vieram ${stats.rows} medições, todas com leitura "0" (sem telemetria no dia, ${period})`;
    } else if (beforeFuture && !result.readings.length) {
      note = `Vieram ${beforeFuture} leituras, todas com data no futuro (relógio do dispositivo ou fuso errado)`;
    }
    if (note) result.warnings!.push(note);
    if (result.health) {
      result.health = {
        ...result.health,
        collect: {
          at: now.toISOString(),
          requests: client.requestsMade,
          rows: stats.rows,
          readings: result.readings.length,
          units: result.devices.length,
          note,
        },
      };
    }
    if (!result.warnings!.length) delete result.warnings;
    return result;
  }

  async listDevices(ctx: ProviderContext): Promise<NormalizedDevice[]> {
    return (await this.collect(ctx, { since: null, lastSyncAt: null })).devices;
  }

  async fetchReadings(ctx: ProviderContext, since: Date | null): Promise<NormalizedReading[]> {
    return (await this.collect(ctx, { since, lastSyncAt: since })).readings;
  }

  /** A SPC Manager entrega por consulta (polling); não envia webhooks. */
  verifyWebhook(_ctx: ProviderContext, _req: WebhookRequest): boolean {
    this.logger.warn('Webhook recebido numa conexão TIM/SPC Manager, que só funciona por consulta: rejeitado');
    return false;
  }

  parseWebhook(): WebhookParseResult {
    return { devices: [], readings: [] };
  }
}
