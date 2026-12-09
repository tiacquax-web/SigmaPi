import { Injectable, Logger } from '@nestjs/common';
import { localDate, zonedMidnight } from '../../../common/utils/zoned.js';
import { APP_TIMEZONE } from '../../../common/utils/timezone.js';
import {
  CollectCursor,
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
import { extractList, mapAlarms, mapHealth, mapReadings, mapUnits } from './tim/spc-mapper.js';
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
 * SigmaPi consulta periodicamente (polling), SÓ LENDO, porque não há homologação.
 *
 * O que é coletado: leitura mais recente do dia por unidade consumidora, leituras horárias,
 * alarmes do dia (consumo acima do limite e fluxo reverso) e o status de saúde do serviço.
 * Filtros por planta e por unidade consumidora são enviados à API.
 *
 * A documentação oficial exige login; por isso caminhos, parâmetros e nomes de campos
 * ficam em `tim/spc-settings.ts` e podem ser ajustados por conexão, sem novo deploy.
 */
@Injectable()
export class TimAdapter implements ProviderAdapter {
  readonly code = 'tim';
  readonly displayName = 'TIM · SPC Manager (Nouvenn)';
  readonly capabilities = { pull: true, webhook: false };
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

  /** Combinações de filtros (planta x unidade) conforme `multiValue`. */
  private filterSets(s: SpcSettings): Record<string, string>[] {
    const dim = (param: string, values: string[]): Record<string, string>[] => {
      if (!param || !values.length) return [{}];
      if (s.params.multiValue === 'comma') return [{ [param]: values.join(',') }];
      return values.map((v) => ({ [param]: v }));
    };
    const plants = dim(s.params.plant, s.filters.plants ?? []);
    const units = dim(s.params.unit, s.filters.units ?? []);
    return plants.flatMap((p) => units.map((u) => ({ ...p, ...u })));
  }

  private periodParams(s: SpcSettings, days: string[], now: Date): { day: string | null; params: Record<string, string> }[] {
    const tz = this.tz(s);
    const fmt = (d: Date) => (s.params.dateFormat === 'datetime' ? d.toISOString() : '');
    if (s.params.periodMode === 'range') {
      const [y, m, d] = days[0].split('-').map(Number);
      const start = zonedMidnight(y, m, d, tz);
      return [
        {
          day: days.length === 1 ? days[0] : null,
          params: {
            [s.params.start]: fmt(start) || days[0],
            [s.params.end]: fmt(now) || days[days.length - 1],
          },
        },
      ];
    }
    return days.map((day) => {
      const [y, m, d] = day.split('-').map(Number);
      return { day, params: { [s.params.date]: fmt(zonedMidnight(y, m, d, tz)) || day } };
    });
  }

  /** GET com paginação opcional. */
  private async getAll(client: SpcClient, s: SpcSettings, path: string, params: Record<string, string>): Promise<unknown[]> {
    if (!s.params.page) return [await client.get(path, params)];
    const pages: unknown[] = [];
    for (let page = s.params.firstPage; page < s.params.firstPage + 100; page++) {
      const body = await client.get(path, {
        ...params,
        [s.params.page]: page,
        ...(s.params.pageSize ? { [s.params.pageSize]: s.params.pageSizeValue } : {}),
      });
      pages.push(body);
      if (extractList(body, s.fields.list).length < s.params.pageSizeValue) break;
    }
    return pages;
  }

  private days(s: SpcSettings, from: Date | null, now: Date): string[] {
    const tz = this.tz(s);
    const earliest = new Date(now.getTime() - s.limits.maxCatchUpDays * 86400_000);
    const start = from ? (from < earliest ? earliest : from) : new Date(now.getTime() - s.limits.backfillDays * 86400_000);
    return localDays(start, now, tz);
  }

  async checkHealth(ctx: ProviderContext): Promise<ProviderHealth> {
    const s = this.settings(ctx);
    if (!s.endpoints.health) return { status: 'unknown', checkedAt: new Date().toISOString(), message: 'Endpoint de saúde não configurado' };
    try {
      return mapHealth(await new SpcClient(s, ctx.credentials).get(s.endpoints.health), s);
    } catch (err) {
      if (err instanceof ProviderRateLimitError) throw err;
      return { status: 'down', checkedAt: new Date().toISOString(), message: err instanceof Error ? err.message : String(err) };
    }
  }

  async testConnection(ctx: ProviderContext): Promise<void> {
    const s = this.settings(ctx);
    const client = new SpcClient(s, ctx.credentials);
    // Uma chamada de dados basta para validar a chave (a de saúde pode ser pública).
    const path = s.endpoints.latest || s.endpoints.units || s.endpoints.health;
    const today = localDays(new Date(), new Date(), this.tz(s))[0];
    await client.get(path, path === s.endpoints.latest ? this.periodParams(s, [today], new Date())[0].params : {});
  }

  async collect(ctx: ProviderContext, cursor: CollectCursor): Promise<CollectResult> {
    const s = this.settings(ctx);
    const tz = this.tz(s);
    const now = new Date();
    const client = new SpcClient(s, ctx.credentials);
    const result: CollectResult = { devices: [], readings: [], alarms: [], warnings: [] };
    const filters = this.filterSets(s);
    const today = localDays(now, now, tz);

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

    // 1) Saúde do serviço (falha aqui não impede a coleta de dados).
    if (s.endpoints.health) {
      await run('Saúde', async () => {
        try {
          result.health = mapHealth(await client.get(s.endpoints.health), s, now);
        } catch (err) {
          if (err instanceof ProviderRateLimitError || err instanceof RequestBudgetExceeded) throw err;
          result.health = { status: 'down', checkedAt: now.toISOString(), message: err instanceof Error ? err.message : String(err) };
        }
      });
    }

    // 2) Cadastro de unidades consumidoras (opcional).
    if (s.endpoints.units) {
      await run('Unidades', async () => {
        for (const f of filters) {
          for (const body of await this.getAll(client, s, s.endpoints.units, f)) result.devices.push(...mapUnits(body, s));
        }
      });
    }

    const take = (body: unknown, day: string | null) => {
      const m = mapReadings(body, s, tz, day);
      result.devices.push(...m.devices);
      result.readings.push(...m.readings);
    };

    // 3) Leituras horárias: do dia da última leitura recebida até hoje (o dia atual é sempre relido).
    if (s.endpoints.hourly) {
      await run('Leituras horárias', async () => {
        for (const period of this.periodParams(s, this.days(s, cursor.since, now), now)) {
          for (const f of filters) {
            for (const body of await this.getAll(client, s, s.endpoints.hourly, { ...period.params, ...f })) take(body, period.day);
          }
        }
      });
    }

    // 4) Leitura mais recente do dia por unidade.
    if (s.endpoints.latest) {
      await run('Leitura mais recente', async () => {
        for (const period of this.periodParams(s, today, now)) {
          for (const f of filters) {
            for (const body of await this.getAll(client, s, s.endpoints.latest, { ...period.params, ...f })) take(body, period.day);
          }
        }
      });
    }

    // 5) Alarmes: dias desde a última coleta concluída.
    if (s.endpoints.alarms) {
      await run('Alarmes', async () => {
        for (const period of this.periodParams(s, this.days(s, cursor.lastSyncAt, now), now)) {
          for (const f of filters) {
            for (const body of await this.getAll(client, s, s.endpoints.alarms, { ...period.params, ...f })) {
              result.alarms.push(...mapAlarms(body, s, tz, period.day));
            }
          }
        }
      });
    }

    // Leituras no futuro (relógio do concentrador errado) são descartadas.
    const limit = now.getTime() + 10 * 60_000;
    result.readings = result.readings.filter((r) => r.time.getTime() <= limit);
    result.devices = mergeDevices(result.devices);
    result.requests = client.requestsMade;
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
