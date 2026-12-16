import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AlertsService } from '../alerts/alerts.service.js';
import { DevicesService } from '../devices/devices.service.js';
import { Device } from '../devices/entities/device.entity.js';
import { ReservoirsService } from '../reservoirs/reservoirs.service.js';
import { MetamClient } from './adapters/metam/metam-client.js';
import { metamIds } from './adapters/metam/metam-mapper.js';
import { MetamSettings, resolveMetamSettings, unitKey } from './adapters/metam/metam-settings.js';
import { ProvidersService } from './providers.service.js';

type Rec = Record<string, unknown>;
const obj = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {});
const arr = (v: unknown): Rec[] => (Array.isArray(v) ? v.filter((x): x is Rec => !!x && typeof x === 'object') : []);
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};
const round = (n: number, d = 4) => Math.round(n * 10 ** d) / 10 ** d;

export interface Actor {
  name: string;
}

/** Local da Metam por trás de um dispositivo do SigmaPi (o equipamento ou um sensor dele). */
interface MetamTarget {
  connectionId: string;
  locationId: number;
  location: Device;
  imei: string;
  clientId: number | null;
  client: MetamClient;
  settings: MetamSettings;
}

export interface MetamRuleView {
  id: number;
  description: string;
  severity: string | null;
  active: boolean;
  type: string | null;
  widgetId: number | null;
  reservoirType: string | null;
  conditions: { field: string; type: string; value: number | null; tolerance: number | null }[];
  timeWithoutCommunication: number | null;
  toleranceSeconds: number | null;
  notifyVia: string | null;
  notifiedUserIds: number[];
  allowedDays: string[];
}

/**
 * Configurações feitas na Metam a partir do SigmaPi: bomba (relés), regras de alerta, cadastro
 * das entradas (capacidade e altura), nomes dos relés, contatos, situação dos alertas e links
 * públicos do supervisório. Só rotas da lista WRITE_ROUTES; cada escrita fica registrada no
 * dispositivo do local (quem, quando, o quê).
 */
@Injectable()
export class MetamActionsService {
  private readonly logger = new Logger(MetamActionsService.name);

  constructor(
    private readonly providers: ProvidersService,
    private readonly devices: DevicesService,
    private readonly reservoirs: ReservoirsService,
    private readonly alerts: AlertsService,
  ) {}

  private async target(deviceId: string): Promise<MetamTarget> {
    const device = await this.devices.findOne(deviceId);
    const locationId = num(device.metadata?.locationId);
    if (device.metadata?.provider !== 'metam' || locationId === null) throw new BadRequestException('Este dispositivo não vem da Metam');
    const conn = await this.providers.loadWithSecrets(device.connectionId);
    if (conn.providerCode !== 'metam') throw new BadRequestException('A conexão deste dispositivo não é da Metam');
    const location =
      device.externalId === metamIds.location(locationId)
        ? device
        : (await this.devices.resolveExternalIds(conn.id, [metamIds.location(locationId)])).get(metamIds.location(locationId))!;
    const imei = String(location.metadata?.imei ?? '');
    if (!imei) throw new BadRequestException('O IMEI do equipamento ainda não chegou da Metam; aguarde a próxima coleta');
    // Telas interativas: chamadas mais próximas (1 s) e teto menor que o da coleta.
    const base = resolveMetamSettings(conn.settings ?? {});
    const settings: MetamSettings = { ...base, limits: { ...base.limits, minRequestIntervalMs: Math.min(base.limits.minRequestIntervalMs, 1000), maxRequestsPerRun: 25 } };
    return {
      connectionId: conn.id,
      locationId,
      location,
      imei,
      clientId: num(location.metadata?.clientId),
      client: new MetamClient(settings, conn.credentials ?? {}),
      settings,
    };
  }

  private async log(t: MetamTarget, actor: Actor, action: string, details: Rec = {}) {
    const prev = Array.isArray(t.location.metadata?.actionLog) ? (t.location.metadata!.actionLog as Rec[]) : [];
    const entry = { at: new Date().toISOString(), by: actor.name, action, ...details };
    this.logger.log(`Metam (local ${t.locationId}) ${action} por ${actor.name}: ${JSON.stringify(details)}`);
    await this.devices.upsertFromProvider(t.connectionId, [{ externalId: t.location.externalId, metadata: { actionLog: [entry, ...prev].slice(0, 30) } }]);
  }

  // ----------------------------------------------------------------- leitura

  /** Tudo o que pode ser configurado num local, lido agora da Metam. */
  async config(deviceId: string) {
    const t = await this.target(deviceId);
    const c = t.client;
    const detail = obj(await c.read(`/last-report/${t.locationId}`));
    const equipment = obj(await c.read(`/equipment/${encodeURIComponent(t.imei)}`));
    const equipmentId = num(equipment.id);
    const inputs = arr(await c.read(`/equipment/${encodeURIComponent(t.imei)}/analogic-input`));
    const outputs = equipmentId !== null ? arr(await c.read(`/equipment-outputs/${equipmentId}`)) : [];
    const rules = await this.rules(t);
    const users = arr(obj(await c.read('/user', { limit: 100, page: 1 })).data);
    const contacts = t.clientId !== null ? arr(obj(await c.read(`/client/${t.clientId}/contacts`)).contacts) : [];
    const perms = arr(await c.read('/permission-profile/my-permissions').catch(() => []));
    const sensors = await this.devices.resolveExternalIds(
      t.connectionId,
      inputs.map((i) => metamIds.analog(t.locationId, i.id)),
    );
    const supervisories = new Set<number>();
    for (const r of await this.reservoirs.findAll()) {
      const sid = num(r.providerData?.supervisoryId);
      if (sid !== null && r.deviceId && [...sensors.values()].some((d) => d.id === r.deviceId)) supervisories.add(sid);
    }
    return {
      connectionId: t.connectionId,
      locationId: t.locationId,
      locationDeviceId: t.location.id,
      locationName: t.location.name,
      imei: t.imei,
      equipmentId,
      clientId: t.clientId,
      hasRelay: equipment.has_relay === true,
      relays: arr(detail.equipment_outputs).map((o, i) => {
        const out = outputs.find((x) => num(x.output_channel) === i + 1);
        return { channel: i + 1, on: o.status === true, name: (out?.description as string) ?? (o.description as string) ?? null, outputId: num(out?.id) };
      }),
      inputs: inputs.map((i) => ({
        id: num(i.id),
        channel: num(i.channel),
        description: i.description ?? null,
        unit: obj(i.unit).description ?? null,
        minValue: num(i.min_value),
        maxValue: num(i.max_value),
        reservoirHeight: num(i.reservoir_height),
        capacityLiters: num(i.reservoir_capacity_in_liters),
        deviceId: sensors.get(metamIds.analog(t.locationId, i.id))?.id ?? null,
      })),
      rules,
      users: users.map((u) => ({ id: num(u.id), name: String(u.name ?? '').trim(), email: u.email ?? null, type: u.type ?? null })),
      contacts: contacts.map((x) => ({ id: num(x.id), name: x.name ?? null, email: x.email ?? null, mobilePhone: x.mobile_phone ?? null, phone: x.phone ?? null })),
      supervisoryIds: [...supervisories],
      permissions: perms.map((p) => ({ module: String(p.module ?? ''), actions: Array.isArray(p.action) ? (p.action as string[]) : [] })),
      actionLog: Array.isArray(t.location.metadata?.actionLog) ? t.location.metadata!.actionLog : [],
    };
  }

  private async rules(t: MetamTarget): Promise<MetamRuleView[]> {
    const list = arr(obj(await t.client.read('/alert', { limit: 100, page: 1 })).data).filter(
      (r) => String(r.equipment_imei ?? '').toUpperCase() === t.imei.toUpperCase(),
    );
    const out: MetamRuleView[] = [];
    for (const r of list.slice(0, 12)) {
      const full = obj(await t.client.read(`/alert/${num(r.id)}`));
      out.push(this.ruleView(num(r.id)!, full));
    }
    return out;
  }

  private ruleView(id: number, full: Rec): MetamRuleView {
    const st = obj(full.alert_settings);
    return {
      id,
      description: String(full.description ?? ''),
      severity: (full.severity as string) ?? null,
      active: full.active !== false,
      type: (st.alert_type as string) ?? null,
      widgetId: num(full.widget_id),
      reservoirType: (full.reservoir_alert_type as string) ?? null,
      conditions: arr(st.conditions).map((c) => ({ field: String(c.field_name ?? ''), type: String(c.condition_type ?? ''), value: num(c.value), tolerance: num(c.tolerance) })),
      timeWithoutCommunication: num(st.time_without_communication),
      toleranceSeconds: num(full.tolerance_to_alert_in_seconds),
      notifyVia: (full.notify_via as string) ?? null,
      notifiedUserIds: Array.isArray(full.notified_user_ids) ? (full.notified_user_ids as number[]) : [],
      allowedDays: Array.isArray(full.allowed_days) ? (full.allowed_days as string[]) : [],
    };
  }

  // ----------------------------------------------------------------- escrita

  /** Liga ou desliga um relé (bomba, válvula). A Metam recebe o estado de todos os relés de uma vez. */
  async setRelay(deviceId: string, channel: number, on: boolean, actor: Actor) {
    const t = await this.target(deviceId);
    const detail = obj(await t.client.read(`/last-report/${t.locationId}`));
    const states = arr(detail.equipment_outputs).map((o) => o.status === true);
    if (channel < 1 || channel > states.length) throw new BadRequestException(`O equipamento tem ${states.length} relé(s)`);
    const before = states[channel - 1];
    states[channel - 1] = on;
    await t.client.send('PUT', `/equipment/${encodeURIComponent(t.imei)}/relay`, states);
    await this.log(t, actor, on ? 'relé ligado' : 'relé desligado', { channel, before });
    return { channel, on, relays: states };
  }

  /** Altera uma regra de alerta da Metam: lê a regra inteira e devolve com as mudanças. */
  async updateRule(
    deviceId: string,
    ruleId: number,
    patch: { description?: string; severity?: string; active?: boolean; toleranceSeconds?: number; notifyVia?: string; notifiedUserIds?: number[]; value?: number; timeWithoutCommunication?: number },
    actor: Actor,
  ) {
    const t = await this.target(deviceId);
    const full = obj(await t.client.read(`/alert/${ruleId}`));
    if (num(full.location_id) !== t.locationId) throw new NotFoundException('Regra de alerta não encontrada neste local');
    const body = this.ruleBody(full, patch);
    await t.client.send('PUT', `/alert/${ruleId}`, body);
    await this.log(t, actor, 'regra de alerta alterada', { ruleId, description: full.description, changes: patch });
    return this.ruleView(ruleId, { ...full, ...body });
  }

  /** Corpo do PUT /alert/{id} (CreateAlertDto) a partir da regra atual + mudanças. */
  ruleBody(full: Rec, patch: Parameters<MetamActionsService['updateRule']>[2]): Rec {
    const settings = { ...obj(full.alert_settings) };
    if (patch.value !== undefined) {
      const conds = arr(settings.conditions);
      if (!conds.length) throw new BadRequestException('Esta regra não tem valor limite para alterar');
      settings.conditions = conds.map((c, i) => (i === 0 ? { ...c, value: patch.value } : c));
    }
    if (patch.timeWithoutCommunication !== undefined) {
      if (settings.alert_type !== 'without_communication') throw new BadRequestException('Esta regra não é de falta de comunicação');
      settings.time_without_communication = patch.timeWithoutCommunication;
    }
    return {
      location_id: full.location_id,
      description: patch.description ?? full.description,
      severity: patch.severity ?? full.severity,
      tolerance_to_alert_in_seconds: patch.toleranceSeconds ?? full.tolerance_to_alert_in_seconds ?? 0,
      notify_via: patch.notifyVia ?? full.notify_via ?? 'push',
      alert_settings: settings,
      notified_user_ids: patch.notifiedUserIds ?? full.notified_user_ids ?? [],
      allowed_days: full.allowed_days ?? ['Todos os Dias'],
      week_days: full.week_days ?? [],
      time_intervals: full.time_intervals ?? [],
      widget_id: full.widget_id ?? null,
      reservoir_alert_type: full.reservoir_alert_type ?? null,
      active: patch.active ?? full.active ?? true,
    };
  }

  /** Cadastro de uma entrada analógica: nome, faixa do sensor, altura e capacidade do reservatório. */
  async updateInput(
    deviceId: string,
    inputId: number,
    patch: { description?: string; minValue?: number; maxValue?: number; reservoirHeight?: number | null; capacityLiters?: number | null },
    actor: Actor,
  ) {
    const t = await this.target(deviceId);
    const input = arr(await t.client.read(`/equipment/${encodeURIComponent(t.imei)}/analogic-input`)).find((i) => num(i.id) === inputId);
    if (!input) throw new NotFoundException('Entrada não encontrada neste equipamento');
    const body = this.inputBody(input, patch);
    await t.client.send('PUT', `/equipment/${encodeURIComponent(t.imei)}/analogic-input/${inputId}`, body);
    await this.log(t, actor, 'entrada alterada', { inputId, changes: patch });
    return body;
  }

  inputBody(input: Rec, patch: Parameters<MetamActionsService['updateInput']>[2]): Rec {
    return {
      description: patch.description ?? input.description,
      channel: input.channel,
      min_value: patch.minValue ?? input.min_value,
      max_value: patch.maxValue ?? input.max_value,
      reverse: input.reverse ?? null,
      unit_id: obj(input.unit).id,
      signal_4a20_id: obj(input.signal_4a20).id,
      measurement_id: obj(input.what_is_measured).id ?? null,
      used_for_consumption: input.used_for_consumption === true,
      prefix: input.prefix ?? null,
      reservoir_height: patch.reservoirHeight !== undefined ? patch.reservoirHeight : (input.reservoir_height ?? null),
      reservoir_capacity_in_liters: patch.capacityLiters !== undefined ? patch.capacityLiters : (input.reservoir_capacity_in_liters ?? null),
    };
  }

  /** Nome de um relé (cria a saída na Metam se ainda não existir). */
  async nameRelay(deviceId: string, channel: number, description: string, actor: Actor) {
    const t = await this.target(deviceId);
    const equipment = obj(await t.client.read(`/equipment/${encodeURIComponent(t.imei)}`));
    const equipmentId = num(equipment.id);
    if (equipmentId === null) throw new BadRequestException('Equipamento não encontrado na Metam');
    const outputs = arr(await t.client.read(`/equipment-outputs/${equipmentId}`));
    const existing = outputs.find((o) => num(o.output_channel) === channel);
    const body = {
      description,
      output_channel: channel,
      contact_type: (existing?.contact_type as string) ?? 'no',
      output_mode: (existing?.output_mode as string) ?? 'status',
      prefix: existing?.prefix ?? null,
    };
    if (existing) await t.client.send('PATCH', `/equipment-outputs/${num(existing.id)}`, body);
    else await t.client.send('POST', `/equipment-outputs/${equipmentId}`, body);
    await this.log(t, actor, 'relé renomeado', { channel, description });
    return { channel, description };
  }

  async saveContact(deviceId: string, contactId: number | null, c: { name: string; email: string; mobilePhone: string; phone?: string | null }, actor: Actor) {
    const t = await this.target(deviceId);
    if (t.clientId === null) throw new BadRequestException('O local não tem cliente na Metam');
    const body = { name: c.name, email: c.email, mobile_phone: c.mobilePhone, phone: c.phone || null };
    if (contactId) await t.client.send('PUT', `/client/${t.clientId}/contact/${contactId}`, body);
    else await t.client.send('POST', `/client/${t.clientId}/contact`, body);
    await this.log(t, actor, contactId ? 'contato alterado' : 'contato criado', { name: c.name });
    return { ok: true };
  }

  async deleteContact(deviceId: string, contactId: number, actor: Actor) {
    const t = await this.target(deviceId);
    if (t.clientId === null) throw new BadRequestException('O local não tem cliente na Metam');
    await t.client.send('DELETE', `/client/${t.clientId}/contact/${contactId}`);
    await this.log(t, actor, 'contato excluído', { contactId });
    return { ok: true };
  }

  async links(deviceId: string, supervisoryId: number) {
    const t = await this.target(deviceId);
    return t.client.read(`/supervisory/generate-link/${supervisoryId}`);
  }

  async createLink(deviceId: string, supervisoryId: number, l: { description: string; expireDate?: string | null; enableChangeRelay?: boolean; enableAlert?: boolean; pin?: string | null }, actor: Actor) {
    const t = await this.target(deviceId);
    const res = await t.client.send('POST', `/supervisory/generate-link/${supervisoryId}`, {
      description: l.description,
      expire_date: l.expireDate || null,
      enable_floor_plan: false,
      enable_change_relay: l.enableChangeRelay === true,
      enable_alert: l.enableAlert !== false,
      pin: l.pin || null,
    });
    await this.log(t, actor, 'link público criado', { supervisoryId, description: l.description, enableChangeRelay: l.enableChangeRelay === true });
    return res;
  }

  async deleteLink(deviceId: string, linkId: number, actor: Actor) {
    const t = await this.target(deviceId);
    await t.client.send('DELETE', `/supervisory/generate-link/${linkId}`);
    await this.log(t, actor, 'link público excluído', { linkId });
    return { ok: true };
  }

  /**
   * Alerta vindo da Metam: marca como visto, muda a situação lá (pendente, encerrado) e/ou
   * deixa um comentário. O alerta da Metam é achado pelo código metam_<uuid>.
   */
  async alertAction(alertId: string, a: { status?: 'pending' | 'finished' | 'normalized' | 'new'; seen?: boolean; comment?: string }, actor: Actor) {
    const alert = await this.alerts.get(alertId);
    const uuid = alert.code?.startsWith('metam_') ? alert.code.slice(6) : null;
    if (!uuid || !alert.deviceId) throw new BadRequestException('Este alerta não veio da Metam');
    const t = await this.target(alert.deviceId);
    const received = arr(obj(await t.client.read(`/location/${t.locationId}/received-alerts`)).received_alerts);
    const hit = received.find((r) => r.alert_uuid === uuid || r.alert_uid === uuid);
    const ruleId = num(hit?.id);
    if (a.seen) await t.client.send('PATCH', `/location/received-alerts/${encodeURIComponent(uuid)}`);
    if (a.status || a.comment) {
      if (ruleId === null) throw new NotFoundException('A Metam não lista mais este alerta neste local');
      if (a.status) await t.client.send('PATCH', `/alert/received-status/${ruleId}`, { status: a.status });
      if (a.comment) await t.client.send('POST', `/alert/${ruleId}/comment`, { comment: a.comment });
    }
    await this.log(t, actor, 'alerta atualizado na Metam', { uuid, ...a });
    return { ok: true, ruleId };
  }

  /**
   * Leva para a Metam o que foi ajustado num reservatório do SigmaPi: capacidade e altura na
   * entrada analógica e os limites das regras de alerta do reservatório (crítico, baixo, alto,
   * transbordo, convertidos de % para a unidade do sensor). As cores do supervisório da Metam
   * não mudam: este usuário só pode ler o supervisório.
   */
  async pushReservoir(reservoirId: string, actor: Actor) {
    const r = await this.reservoirs.findOne(reservoirId);
    if (!r.deviceId) throw new BadRequestException('Reservatório sem sensor');
    const sensor = await this.devices.findOne(r.deviceId);
    const inputId = num(sensor.metadata?.inputId);
    if (sensor.metadata?.provider !== 'metam' || inputId === null) throw new BadRequestException('O sensor deste reservatório não vem da Metam');
    const t = await this.target(sensor.id);
    const input = arr(await t.client.read(`/equipment/${encodeURIComponent(t.imei)}/analogic-input`)).find((i) => num(i.id) === inputId);
    if (!input) throw new NotFoundException('Entrada do sensor não encontrada na Metam');
    const unit = String(obj(input.unit).description ?? '');
    const rule = t.settings.unitMetrics[unitKey(unit)];
    const factor = rule?.metric === 'level_cm' ? (rule.factor ?? 1) : null;
    const height = factor && r.heightCm ? round(r.heightCm / factor) : num(input.reservoir_height);
    const changes: string[] = [];

    const body = this.inputBody(input, { reservoirHeight: height, capacityLiters: r.capacityLiters });
    if (body.reservoir_height !== input.reservoir_height || body.reservoir_capacity_in_liters !== input.reservoir_capacity_in_liters) {
      await t.client.send('PUT', `/equipment/${encodeURIComponent(t.imei)}/analogic-input/${inputId}`, body);
      changes.push(`capacidade ${r.capacityLiters} L e altura ${height ?? '—'} ${unit}`);
    }

    const widgetId = num(r.providerData?.widgetId);
    const pctByType: Record<string, number | null | undefined> = {
      danger: r.settings?.criticalLevelPercent,
      alert: r.minLevelPercent,
      maximum: r.maxLevelPercent,
      overflow: r.settings?.overflowLevelPercent,
    };
    if (widgetId !== null && height) {
      const field = `input4a20_${num(input.channel)}`;
      const list = arr(obj(await t.client.read('/alert', { limit: 100, page: 1 })).data).filter((x) => num(x.widget_id) === widgetId);
      for (const item of list) {
        const pct = pctByType[String(item.reservoir_alert_type)];
        if (pct === null || pct === undefined) continue;
        const full = obj(await t.client.read(`/alert/${num(item.id)}`));
        const cond = arr(obj(full.alert_settings).conditions)[0];
        if (!cond || cond.field_name !== field) continue;
        const value = round((pct / 100) * height);
        if (num(cond.value) !== null && Math.abs(num(cond.value)! - value) < 1e-4) continue;
        await t.client.send('PUT', `/alert/${num(item.id)}`, this.ruleBody(full, { value }));
        changes.push(`regra "${full.description}" em ${pct}% (${value} ${unit})`);
      }
    }
    if (changes.length) await this.log(t, actor, 'reservatório enviado à Metam', { reservoir: r.name, changes });
    return { changes };
  }
}
