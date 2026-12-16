import { Injectable, Logger } from '@nestjs/common';
import {
  CollectCursor,
  CollectResult,
  ConnectionTestReport,
  NormalizedDevice,
  NormalizedReading,
  ProviderAdapter,
  ProviderContext,
  ProviderHealth,
  WebhookParseResult,
  WebhookRequest,
} from '../provider-adapter.interface.js';
import { MetamClient } from './metam/metam-client.js';
import { MetamLocation, locationDevice, mapAlerts, mapHealth, mapLocationDetail, parseLocations } from './metam/metam-mapper.js';
import { METAM_DEFAULTS, MetamSettings, resolveMetamSettings } from './metam/metam-settings.js';
import { mergeDevices } from './tim.adapter.js';
import { ProviderRateLimitError, RequestBudgetExceeded } from './tim/spc-client.js';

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
      const d = mapLocationDetail(await client.get(s.endpoints.locationDetail.replace('{id}', String(latest.id))), latest, s);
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

  async collect(ctx: ProviderContext, cursor: CollectCursor): Promise<CollectResult> {
    let s = this.settings(ctx);
    const now = new Date();
    const client = new MetamClient(s, ctx.credentials);
    s = { ...s, timezone: await client.timezone() };
    const result: CollectResult = { devices: [], readings: [], alarms: [], warnings: [] };
    const budget = (label: string) => (err: unknown) => {
      if (err instanceof RequestBudgetExceeded) {
        result.warnings!.push(`${label}: limite de ${s.limits.maxRequestsPerRun} chamadas por coleta atingido; o restante vem na próxima`);
        return;
      }
      throw err;
    };

    // 1) Locais (inventário + data do último envio).
    const locations = await this.listLocations(client, s);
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
        const body = await client.get(s.endpoints.locationDetail.replace('{id}', String(loc.id)));
        const d = mapLocationDetail(body, loc, s);
        result.devices.push(...d.devices);
        result.readings.push(...d.readings);
        d.unknownUnits.forEach((u) => unknownUnits.add(u));
      }
    })().catch(budget('Leituras'));
    if (unknownUnits.size) result.warnings!.push(`Unidades sem métrica conhecida (gravadas como "analog"): ${[...unknownUnits].join(', ')}`);

    // 3) Alertas da Metam, do mais novo para o mais antigo, até chegar na última coleta.
    if (s.importAlerts && s.endpoints.alerts) {
      const since = cursor.lastSyncAt ? new Date(cursor.lastSyncAt.getTime() - margin) : new Date(now.getTime() - 24 * 3600_000);
      let unmatched = 0;
      await (async () => {
        let page: number | null = 1;
        for (let i = 0; page && i < s.limits.maxAlertPages; i++) {
          const body = await client.get(s.endpoints.alerts, { limit: s.limits.pageSize, page, order_by: 'date', order: 'desc' });
          const a = mapAlerts(body, locations, s, since);
          result.alarms.push(...a.alarms);
          unmatched += a.unmatched;
          page = a.reachedOld ? null : a.nextPage;
        }
      })().catch(budget('Alertas'));
      if (unmatched) this.logger.warn(`Metam: ${unmatched} alerta(s) sem local correspondente na listagem (ignorados)`);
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
