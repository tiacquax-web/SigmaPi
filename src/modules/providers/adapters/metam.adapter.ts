import { Injectable, Logger } from '@nestjs/common';
import {
  CollectCursor,
  CollectResult,
  ConnectionTestReport,
  NormalizedAlarm,
  NormalizedDevice,
  NormalizedReading,
  ProviderAdapter,
  ProviderContext,
  ProviderHealth,
  WebhookParseResult,
  WebhookRequest,
} from '../provider-adapter.interface.js';
import { MetamClient } from './metam/metam-client.js';
import {
  ChannelMap,
  MetamRule,
  channelsFromDetail,
  fillPath,
  mapAlertRules,
  mapAnalogConfig,
  mapEquipment,
  mapEvents,
  mapLocationAlerts,
  mapSupervisory,
} from './metam/metam-extra.js';
import { MetamLocation, locationDevice, mapAlerts, mapHealth, mapLocationDetail, metamIds, parseLocations } from './metam/metam-mapper.js';
import { METAM_DEFAULTS, MetamSettings, resolveMetamSettings } from './metam/metam-settings.js';
import { mergeDevices } from './tim.adapter.js';
import { ProviderRateLimitError, RequestBudgetExceeded } from './tim/spc-client.js';

interface MetamCache {
  channels: ChannelMap;
  /** Quando o cadastro do equipamento/entradas de cada local foi lido (ms). */
  configAt: Map<number, number>;
  rulesAt: number;
  rules: Map<number, MetamRule[]>;
  /** Dias de histórico ainda a buscar. */
  history: { locationId: number; from: number; to: number }[];
}

/** "AAAA-MM-DD HH:MM:SS" no fuso informado (formato que a Metam espera nas datas do histórico). */
export function wallClock(d: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz || 'America/Sao_Paulo',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(d);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return `${g('year')}-${g('month')}-${g('day')} ${g('hour')}:${g('minute')}:${g('second')}`;
}

/**
 * Metam: monitoramento de reservatórios de água, cisternas e afins.
 * O SigmaPi consulta periodicamente (polling) a mesma API do painel da Metam, SÓ CONSULTANDO,
 * com o e-mail e a senha de um usuário da plataforma.
 *
 * Por coleta: (1) lista os locais com a data do último envio; (2) busca o detalhe só dos locais
 * que enviaram algo novo desde a última coleta (entradas analógicas e digitais com as leituras);
 * (3) lê os alertas recentes. Cada local vira um dispositivo (equipamento) e cada entrada
 * vira outro, para que cada sensor de nível possa ser ligado a um reservatório.
 */
@Injectable()
export class MetamAdapter implements ProviderAdapter {
  readonly code = 'metam';
  readonly displayName = 'Metam (reservatórios)';
  readonly capabilities = { pull: true, webhook: false };
  readonly defaultSettings = METAM_DEFAULTS;
  private readonly logger = new Logger(MetamAdapter.name);

  settings(ctx: ProviderContext): MetamSettings {
    return resolveMetamSettings(ctx.settings);
  }

  pollIntervalMinutes(ctx: ProviderContext): number {
    return Math.max(1, this.settings(ctx).limits.pollIntervalMinutes);
  }

  /** Todas as páginas da listagem de locais (com teto de segurança). */
  private async listLocations(client: MetamClient, s: MetamSettings): Promise<MetamLocation[]> {
    const out: MetamLocation[] = [];
    let page: number | null = 1;
    for (let i = 0; page && i < 50; i++) {
      const body = await client.get(s.endpoints.locations, { limit: s.limits.pageSize, page });
      if (!body || typeof body !== 'object' || !Array.isArray((body as Record<string, unknown>).data)) {
        const sample = typeof body === 'string' ? body.slice(0, 120) : JSON.stringify(body ?? null).slice(0, 120);
        throw new Error(`Metam respondeu fora do formato esperado (sem a lista "data"). Confira a URL base. Início da resposta: ${sample}`);
      }
      const r = parseLocations(body, s);
      out.push(...r.items);
      page = r.nextPage && r.nextPage !== page ? r.nextPage : null;
    }
    return out;
  }

  async checkHealth(ctx: ProviderContext): Promise<ProviderHealth> {
    const s = this.settings(ctx);
    const now = new Date();
    if (!s.endpoints.health) return { status: 'unknown', checkedAt: now.toISOString(), message: 'Health check não configurado' };
    try {
      const { httpStatus, body } = await new MetamClient(s, ctx.credentials).health();
      return mapHealth(httpStatus, body, now);
    } catch (err) {
      if (err instanceof ProviderRateLimitError) throw err;
      return { status: 'down', checkedAt: now.toISOString(), message: err instanceof Error ? err.message : String(err) };
    }
  }

  /** Teste de verdade: login, listagem de locais e o detalhe do local que enviou por último. */
  async testConnection(ctx: ProviderContext): Promise<ConnectionTestReport> {
    let s = this.settings(ctx);
    const client = new MetamClient(s, ctx.credentials);
    client.forget(); // o teste sempre faz login de novo, para validar a senha atual
    await client.token();
    const checks = ['Login aceito pela Metam'];
    s = { ...s, timezone: await client.timezone() };
    checks.push(`Datas da Metam lidas no fuso ${s.timezone}`);
    const locations = await this.listLocations(client, s);
    const silent = locations.filter((l) => l.raw.communicating_equipment === false).length;
    checks.push(`${locations.length} local(is) visível(is) para este usuário${silent ? `, ${silent} sem comunicação` : ''}`);
    const latest = [...locations].sort((a, b) => (b.lastReport?.getTime() ?? 0) - (a.lastReport?.getTime() ?? 0))[0];
    let sensors: { name?: string; unit?: unknown }[] = [];
    if (latest) {
      const d = mapLocationDetail(await client.get(fillPath(s.endpoints.locationDetail, { id: latest.id })), latest, s);
      const inputs = d.devices.filter((x) => x.metadata?.input);
      sensors = inputs.map((x) => ({ name: x.name, unit: x.metadata?.measurementUnit }));
      checks.push(`Último envio: "${latest.name}" com ${inputs.length} entrada(s) e ${d.readings.length} leitura(s)`);
      if (d.unknownUnits.length) checks.push(`Unidades sem métrica conhecida (gravadas como "analog"): ${d.unknownUnits.join(', ')}`);
    }
    let health: ProviderHealth | undefined;
    if (s.endpoints.health) {
      health = await this.checkHealth(ctx).catch(() => undefined);
      if (health) checks.push(`Health check: ${health.status === 'ok' ? 'serviço operando' : health.message}`);
    }
    return {
      checks,
      ...(health ? { health } : {}),
      details: { locations: locations.slice(0, 5).map((l) => ({ id: l.id, name: l.name, client: l.clientName })), sensors: sensors.slice(0, 10) },
    };
  }

  /** Cadastros que mudam pouco, guardados entre coletas (por conexão). */
  private readonly caches = new Map<string, MetamCache>();

  private cacheFor(connectionId: string): MetamCache {
    let c = this.caches.get(connectionId);
    if (!c) {
      c = { channels: new Map(), configAt: new Map(), rulesAt: 0, rules: new Map(), history: [] };
      this.caches.set(connectionId, c);
    }
    return c;
  }

  async collect(ctx: ProviderContext, cursor: CollectCursor): Promise<CollectResult> {
    let s = this.settings(ctx);
    const now = new Date();
    const client = new MetamClient(s, ctx.credentials);
    const cache = this.cacheFor(ctx.connection?.id ?? 'default');
    s = { ...s, timezone: await client.timezone() };
    const result: CollectResult = { devices: [], readings: [], alarms: [], warnings: [] };
    const budget = (label: string) => (err: unknown) => {
      if (err instanceof RequestBudgetExceeded) {
        result.warnings!.push(`${label}: limite de ${s.limits.maxRequestsPerRun} chamadas por coleta atingido; o restante vem na próxima`);
        return;
      }
      throw err;
    };
    /** Partes opcionais: uma falha (ex.: usuário sem permissão) vira aviso e não derruba a coleta. */
    const optional = (label: string) => (err: unknown) => {
      if (err instanceof RequestBudgetExceeded) return budget(label)(err);
      if (err instanceof ProviderRateLimitError) throw err;
      result.warnings!.push(`${label}: ${err instanceof Error ? err.message : String(err)}`);
    };

    // 1) Locais (inventário + data do último envio).
    const locations = await this.listLocations(client, s);
    const byId = new Map(locations.map((l) => [l.id, l]));
    result.devices.push(...locations.map(locationDevice));

    // 2) Detalhe só de quem enviou algo depois da última coleta (com folga). Os que enviaram há
    // mais tempo primeiro, para que nenhum fique para trás quando o limite de chamadas é atingido.
    const margin = 15 * 60_000;
    const after = cursor.lastSyncAt ? cursor.lastSyncAt.getTime() - margin : null;
    const due = locations
      .filter((l) => after === null || !l.lastReport || l.lastReport.getTime() > after)
      .sort((a, b) => (a.lastReport?.getTime() ?? 0) - (b.lastReport?.getTime() ?? 0));
    const unknownUnits = new Set<string>();
    await (async () => {
      for (const loc of due) {
        const body = await client.get(fillPath(s.endpoints.locationDetail, { id: loc.id }));
        const d = mapLocationDetail(body, loc, s);
        channelsFromDetail(body, loc.id, cache.channels);
        result.devices.push(...d.devices);
        result.readings.push(...d.readings);
        d.unknownUnits.forEach((u) => unknownUnits.add(u));
      }
    })().catch(budget('Leituras'));
    if (unknownUnits.size) result.warnings!.push(`Unidades sem métrica conhecida (gravadas como "analog"): ${[...unknownUnits].join(', ')}`);

    // 3) Cadastro do equipamento e das entradas (capacidade e altura do reservatório), relido
    // de tempos em tempos.
    const refreshMs = Math.max(1, s.limits.configRefreshHours) * 3600_000;
    await (async () => {
      for (const loc of locations) {
        if (!s.endpoints.equipment || !s.endpoints.analogInputs) break;
        if (!loc.imei || now.getTime() - (cache.configAt.get(loc.id) ?? 0) < refreshMs) continue;
        const eq = await client.get(fillPath(s.endpoints.equipment, { imei: loc.imei }));
        result.devices.push(mapEquipment(eq, loc.id));
        const inputs = await client.get(fillPath(s.endpoints.analogInputs, { imei: loc.imei }));
        result.devices.push(...mapAnalogConfig(inputs, loc.id, cache.channels));
        cache.configAt.set(loc.id, now.getTime());
      }
    })().catch(optional('Cadastro dos equipamentos'));

    // 4) Supervisório: widgets de reservatório (capacidade, faixas, tendência, consumo do dia).
    const widgetDevices = new Map<number, string>();
    if (s.endpoints.supervisories && (s.reservoirs.sync || s.reservoirs.autoCreate)) {
      result.reservoirs = [];
      await (async () => {
        const list = await client.get(s.endpoints.supervisories, { limit: s.limits.pageSize, page: 1 });
        const ids = (Array.isArray((list as { data?: unknown })?.data) ? (list as { data: { id?: unknown }[] }).data : [])
          .map((x) => Number(x?.id))
          .filter((x) => Number.isFinite(x))
          .slice(0, s.limits.maxSupervisories);
        let pending = 0;
        for (const id of ids) {
          const body = await client.get(fillPath(s.endpoints.supervisoryDetail, { id }));
          const r = mapSupervisory(body, id, cache.channels, byId, s, now);
          result.reservoirs!.push(...r.reservoirs);
          r.widgetDevices.forEach((v, k) => widgetDevices.set(k, v));
          pending += r.pending;
        }
        if (pending) result.warnings!.push(`${pending} reservatório(s) do supervisório aguardando o cadastro das entradas (vêm na próxima coleta)`);
      })().catch(optional('Supervisório'));
    }

    // 5) Regras de alerta configuradas na Metam (ficam no dispositivo do local).
    if (s.endpoints.alertRules && now.getTime() - cache.rulesAt >= refreshMs) {
      await (async () => {
        const rules = new Map<number, MetamRule[]>();
        let page: number | null = 1;
        for (let i = 0; page && i < 5; i++) {
          const r = mapAlertRules(await client.get(s.endpoints.alertRules, { limit: s.limits.pageSize, page }), locations);
          r.byLocation.forEach((v, k) => rules.set(k, [...(rules.get(k) ?? []), ...v]));
          page = r.nextPage && r.nextPage !== page ? r.nextPage : null;
        }
        cache.rules = rules;
        cache.rulesAt = now.getTime();
        for (const loc of locations) {
          const list = rules.get(loc.id) ?? [];
          result.devices.push({
            externalId: metamIds.location(loc.id),
            metadata: { alertRules: list.map((x) => ({ id: x.id, description: x.description, severity: x.severity, widgetId: x.widgetId, reservoirType: x.reservoirType, active: x.active })) },
          });
        }
      })().catch(optional('Regras de alerta'));
    }

    // 6) Alertas da Metam, do mais novo para o mais antigo, até chegar na última coleta. Os locais
    // com alerta recente são lidos um a um, para saber a regra (e o sensor) e se já normalizou.
    if (s.importAlerts && s.endpoints.alerts) {
      const since = cursor.lastSyncAt ? new Date(cursor.lastSyncAt.getTime() - margin) : new Date(now.getTime() - 24 * 3600_000);
      let unmatched = 0;
      const global: NormalizedAlarm[] = [];
      await (async () => {
        let page: number | null = 1;
        for (let i = 0; page && i < s.limits.maxAlertPages; i++) {
          const body = await client.get(s.endpoints.alerts, { limit: s.limits.pageSize, page, order_by: 'date', order: 'desc' });
          const a = mapAlerts(body, locations, s, new Date(since.getTime() - 24 * 3600_000));
          global.push(...a.alarms);
          unmatched += a.unmatched;
          page = a.reachedOld ? null : a.nextPage;
        }
      })().catch(budget('Alertas'));
      if (unmatched) this.logger.warn(`Metam: ${unmatched} alerta(s) sem local correspondente na listagem (ignorados)`);

      const ruleWidget = new Map<number, number | null>();
      cache.rules.forEach((list) => list.forEach((r) => ruleWidget.set(r.id, r.widgetId)));
      const detailed = new Set<string>();
      const recentLocs = [...new Set(global.map((a) => a.externalDeviceId))]
        .map((ext) => locations.find((l) => metamIds.location(l.id) === ext))
        .filter((l): l is MetamLocation => !!l);
      if (s.endpoints.locationAlerts) {
        await (async () => {
          for (const loc of recentLocs.slice(0, 5)) {
            const body = await client.get(fillPath(s.endpoints.locationAlerts, { id: loc.id }));
            result.alarms.push(...mapLocationAlerts(body, loc, ruleWidget, widgetDevices, s, since));
            detailed.add(metamIds.location(loc.id));
          }
        })().catch(optional('Alertas por local'));
      }
      // Locais não detalhados: fica o alerta da listagem geral (no local), se for novo.
      result.alarms.push(...global.filter((a) => !detailed.has(a.externalDeviceId) && a.time >= since && !a.resolved));
    }

    // 7) Histórico: na primeira coleta (ou depois de uma parada longa) traz os últimos dias, um
    // dia por chamada, aos poucos, para não estourar o limite de chamadas.
    const gap = cursor.lastSyncAt ? now.getTime() - cursor.lastSyncAt.getTime() : Infinity;
    if (s.backfillDays > 0 && s.endpoints.events && gap > 20 * 60_000) {
      const start = Math.max(cursor.lastSyncAt ? cursor.lastSyncAt.getTime() - margin : 0, now.getTime() - s.backfillDays * 24 * 3600_000);
      for (const loc of due) {
        if (cache.history.some((j) => j.locationId === loc.id)) continue;
        for (let to = now.getTime() - 25 * 60_000; to > start; to -= 24 * 3600_000) {
          cache.history.push({ locationId: loc.id, from: Math.max(start, to - 24 * 3600_000), to });
        }
      }
    }
    if (cache.history.length) {
      await (async () => {
        for (let i = 0; i < s.limits.maxHistoryCallsPerRun && cache.history.length; i++) {
          const job = cache.history[0];
          if (!cache.channels.has(job.locationId)) break; // aguarda conhecer as entradas
          const body = await client.get(fillPath(s.endpoints.events, { id: job.locationId }), {
            start_date_hour: wallClock(new Date(job.from), s.timezone),
            end_date_hour: wallClock(new Date(job.to), s.timezone),
          });
          result.readings.push(...mapEvents(body, job.locationId, cache.channels, s));
          cache.history.shift();
        }
      })().catch(optional('Histórico'));
      if (cache.history.length) result.warnings!.push(`Histórico: faltam ${cache.history.length} dia(s) de envios; vêm nas próximas coletas`);
    }

    result.health = { status: 'ok', checkedAt: now.toISOString(), message: 'API respondendo às consultas' };
    const limit = now.getTime() + 10 * 60_000; // relógio do equipamento adiantado: descarta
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

  /** A Metam entrega por consulta (polling); não envia webhooks. */
  verifyWebhook(_ctx: ProviderContext, _req: WebhookRequest): boolean {
    this.logger.warn('Webhook recebido numa conexão Metam, que só funciona por consulta: rejeitado');
    return false;
  }

  parseWebhook(): WebhookParseResult {
    return { devices: [], readings: [] };
  }
}
