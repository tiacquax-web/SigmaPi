import { BadRequestException, BeforeApplicationShutdown, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { OnEvent } from '@nestjs/event-emitter';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import * as webpush from 'web-push';
import { AlertEvent, Events } from '../../common/events.js';
import { currentTenantId, runAsSystem, runWithTenant } from '../../common/tenancy/tenant-context.js';
import { BrandingService } from '../branding/branding.service.js';
import { CondoContextService } from '../condominiums/condo-context.service.js';
import type { AlertRule } from '../alerts/entities/alert-rule.entity.js';
import { isResidentAlert } from '../residents/resident-alerts.js';
import { NotificationLogService } from '../notifications/log/notification-log.service.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { appIconUrl } from './app-icon.service.js';
import { SubscribePushDto } from './push.dto.js';
import { buildMessages, isPushEndpoint, PushAlert, PushMessage } from './push-rules.js';
import { PushSubscription } from './push-subscription.entity.js';

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

type Row = Pick<PushSubscription, 'id' | 'endpoint' | 'p256dh' | 'auth' | 'minSeverity' | 'topics' | 'deviceLabel'> & {
  /** null = empresa inteira. */
  condominiumIds: string[] | null;
  /** Unidades em que mora hoje e o condomínio da primeira (marca do aviso). */
  unitIds: string[];
  homeCondoId: string | null;
  userName: string;
  userEmail: string;
};

/** Moradias atuais do usuário u. */
const HOME = `FROM unit_residents h JOIN units x ON x.id = h.unit_id
                WHERE h.user_id = u.id AND h.accepted_at IS NOT NULL AND (h.ends_at IS NULL OR h.ends_at > now())`;

/** Junta os alertas que abrem quase ao mesmo tempo (ex.: queda de um gateway). */
const BATCH_MS = 4000;
const MAX_DEVICES = 10;
const PARALLEL = 20;
/** O serviço de push guarda o aviso por este tempo se o celular estiver sem sinal. */
const TTL_SECONDS = 12 * 3600;

/**
 * Aviso de alerta no aparelho com o painel fechado (Web Push). Cada usuário liga nos aparelhos
 * que quiser; síndico e administradora só recebem os alertas dos próprios condomínios.
 */
@Injectable()
export class PushService implements BeforeApplicationShutdown {
  private readonly logger = new Logger(PushService.name);
  private keysPromise: Promise<VapidKeys> | null = null;
  private readonly queue = new Map<string, { alerts: PushAlert[]; timer: NodeJS.Timeout }>();

  constructor(
    @InjectRepository(PushSubscription) private readonly subs: Repository<PushSubscription>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly config: ConfigService,
    private readonly tenants: TenantsService,
    private readonly brands: BrandingService,
    private readonly context: CondoContextService,
    private readonly log: NotificationLogService,
  ) {}

  // ------------------------------------------------------------ chaves do servidor
  /** Geradas uma vez e guardadas no banco: trocar as chaves desligaria todos os aparelhos. */
  private keys(): Promise<VapidKeys> {
    this.keysPromise ??= this.loadKeys().catch((e) => {
      this.keysPromise = null;
      throw e;
    });
    return this.keysPromise;
  }

  private loadKeys(): Promise<VapidKeys> {
    return runAsSystem(async () => {
      const read = async () => (await this.db.query(`SELECT value FROM system_secrets WHERE name = 'vapid'`))[0]?.value as VapidKeys | undefined;
      const saved = await read();
      if (saved) return saved;
      await this.db.query(`INSERT INTO system_secrets (name, value) VALUES ('vapid', $1) ON CONFLICT (name) DO NOTHING`, [JSON.stringify(webpush.generateVAPIDKeys())]);
      return (await read())!;
    });
  }

  async publicKey() {
    return (await this.keys()).publicKey;
  }

  // ------------------------------------------------------------ aparelhos do usuário
  private view(s: PushSubscription) {
    return { id: s.id, deviceLabel: s.deviceLabel, minSeverity: s.minSeverity, topics: s.topics, lastSentAt: s.lastSentAt, createdAt: s.createdAt };
  }

  async list(userId: string) {
    return (await this.subs.find({ where: { userId }, order: { createdAt: 'DESC' } })).map((s) => this.view(s));
  }

  async find(userId: string, endpoint: string) {
    const s = await this.subs.findOne({ where: { userId, endpoint } });
    return s ? this.view(s) : null;
  }

  async subscribe(userId: string, dto: SubscribePushDto) {
    if (!isPushEndpoint(dto.endpoint)) throw new BadRequestException('Este navegador usa um serviço de avisos que não é aceito');
    // O mesmo aparelho pode ter sido de outro usuário, até de outra empresa: vale o último que ligou.
    await runAsSystem(() => this.db.query(`DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id <> $2`, [dto.endpoint, userId]));
    await this.db.query(
      `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, device_label, min_severity, topics)
       VALUES ($1, $2, $3, $4, coalesce($5, ''), coalesce($6, 'warning'), coalesce($7, 'all'))
       ON CONFLICT (endpoint) DO UPDATE SET p256dh = excluded.p256dh, auth = excluded.auth,
         device_label = coalesce($5, push_subscriptions.device_label),
         min_severity = coalesce($6, push_subscriptions.min_severity),
         topics = coalesce($7, push_subscriptions.topics), updated_at = now()`,
      [userId, dto.endpoint, dto.keys.p256dh, dto.keys.auth, dto.deviceLabel ?? null, dto.minSeverity ?? null, dto.topics ?? null],
    );
    // Aparelhos antigos abandonados não se acumulam.
    await this.db.query(
      `DELETE FROM push_subscriptions WHERE user_id = $1 AND id NOT IN
         (SELECT id FROM push_subscriptions WHERE user_id = $1 ORDER BY updated_at DESC LIMIT ${MAX_DEVICES})`,
      [userId],
    );
    return this.find(userId, dto.endpoint);
  }

  async unsubscribe(userId: string, endpoint: string) {
    await this.subs.delete({ userId, endpoint });
    return { ok: true };
  }

  async removeDevice(userId: string, id: string) {
    await this.subs.delete({ userId, id });
    return { ok: true };
  }

  async test(userId: string, endpoint: string) {
    const [row] = await this.rows('s.user_id = $1 AND s.endpoint = $2', [userId, endpoint]);
    if (!row) throw new NotFoundException('Os avisos não estão ligados neste aparelho');
    const tenant = await this.tenants.current();
    const condo = this.brandCondo(row);
    const scope = condo ? [condo] : null;
    const brand = await this.brands.publicFor({ tenantId: tenant.id, condominiumIds: scope });
    const error = await this.send(row, {
      title: brand.productName,
      body: 'Tudo certo: os alertas vão chegar neste aparelho mesmo com o painel fechado.',
      tag: 'test',
      url: '/',
      urgent: true,
      ...(await this.icons(tenant.id, scope)),
    });
    if (error) throw new BadRequestException(`O aviso não foi entregue (${error}). Desligue e ligue os avisos neste aparelho.`);
    return { ok: true };
  }

  // ------------------------------------------------------------ alertas
  @OnEvent(Events.ALERT_OPENED, { async: true })
  async onAlertOpened({ alert, rule }: { alert: AlertEvent; rule?: AlertRule | null }) {
    const tenantId = currentTenantId();
    if (!tenantId) return;
    try {
      const ctx = await this.context.forAlert(alert);
      const item: PushAlert = {
        id: alert.id,
        severity: alert.severity,
        message: alert.message,
        condominiumId: ctx.condominium?.id ?? null,
        condominiumName: ctx.condominium?.name ?? null,
        place: ctx.unit ? `Unidade ${ctx.unit.label}` : (ctx.reservoir?.name ?? null),
        fromReservoir: !!ctx.reservoir,
        residentUnitId: ctx.unit?.notifyAlerts && isResidentAlert(alert, rule ?? null) ? ctx.unit.id : null,
      };
      const pending = this.queue.get(tenantId);
      if (pending) pending.alerts.push(item);
      else this.queue.set(tenantId, { alerts: [item], timer: setTimeout(() => void this.flush(tenantId), BATCH_MS) });
    } catch (e) {
      this.logger.error(`Falha ao preparar o aviso do alerta ${alert.id}: ${e}`);
    }
  }

  /** Reinício do servidor: envia o que ainda estava juntando. */
  async beforeApplicationShutdown() {
    await Promise.all([...this.queue.keys()].map((t) => this.flush(t)));
  }

  private async flush(tenantId: string) {
    const batch = this.queue.get(tenantId);
    if (!batch) return;
    clearTimeout(batch.timer);
    this.queue.delete(tenantId);
    try {
      await runWithTenant(tenantId, () => this.deliver(batch.alerts));
    } catch (e) {
      this.logger.error(`Falha ao enviar avisos aos aparelhos: ${e}`);
    }
  }

  private async deliver(alerts: PushAlert[]) {
    const tenant = await this.tenants.current();
    if (!tenant.active) return;
    const rows = await this.rows();
    if (!rows.length) return;
    // Equipe e administradora veem a marca da empresa; quem só tem um condomínio, a dele.
    const only = (r: Row) => this.brandCondo(r);
    const icons = new Map<string | null, Awaited<ReturnType<PushService['icons']>>>();
    for (const c of new Set(rows.map(only))) icons.set(c, await this.icons(tenant.id, c ? [c] : null));
    const jobs = rows.flatMap((row) => buildMessages(row, alerts, icons.get(only(row))!).map((msg) => ({ row, msg })));
    for (let i = 0; i < jobs.length; i += PARALLEL) {
      await Promise.all(
        jobs.slice(i, i + PARALLEL).map(async ({ row, msg }) => {
          const error = await this.send(row, msg);
          const single = alerts.find((a) => `alert-${a.id}` === msg.tag);
          await this.log.record({
            channel: 'push',
            kind: Events.ALERT_OPENED,
            recipient: row.userEmail,
            recipientName: row.userName,
            subject: `${msg.title}: ${msg.body}`,
            status: error ? 'failed' : 'sent',
            detail: error ?? (row.deviceLabel || null),
            condominiumId: single?.condominiumId ?? only(row),
          });
        }),
      );
    }
  }

  /** Quem só administra ou só mora em um condomínio vê a marca dele. */
  private brandCondo(r: Pick<Row, 'condominiumIds' | 'homeCondoId'>): string | null {
    if (!r.condominiumIds) return null;
    return r.condominiumIds.length === 1 ? r.condominiumIds[0] : r.condominiumIds.length ? null : r.homeCondoId;
  }

  /** Aviso para uma pessoa (ex.: meta de consumo). Devolve em quantos aparelhos chegou. */
  async notifyUser(userId: string, condominiumId: string, kind: string, msg: Pick<PushMessage, 'title' | 'body' | 'tag' | 'url'>): Promise<number> {
    const rows = await this.rows('s.user_id = $1', [userId]);
    if (!rows.length) return 0;
    const icons = await this.icons((await this.tenants.current()).id, [condominiumId]);
    let sent = 0;
    for (const row of rows) {
      const error = await this.send(row, { ...msg, ...icons, urgent: false });
      if (!error) sent++;
      await this.log.record({ channel: 'push', kind, recipient: row.userEmail, recipientName: row.userName, subject: `${msg.title}: ${msg.body}`, status: error ? 'failed' : 'sent', detail: error ?? (row.deviceLabel || null), condominiumId });
    }
    return sent;
  }

  private async icons(tenantId: string, condominiumIds: string[] | null) {
    const brand = await this.brands.publicFor({ tenantId, condominiumIds });
    return { icon: appIconUrl(brand, 'any-192'), badge: appIconUrl(brand, 'badge-96') };
  }

  /** Aparelhos de usuários ativos da empresa da operação. */
  private rows(where = 'true', params: unknown[] = []): Promise<Row[]> {
    return this.db.query(
      `SELECT s.id, s.endpoint, s.p256dh, s.auth, s.min_severity AS "minSeverity", s.topics, s.device_label AS "deviceLabel",
              CASE WHEN u.access_scope <> 'company' THEN ARRAY(
                SELECT a.condominium_id::text FROM user_access a WHERE a.user_id = u.id AND u.access_scope = 'condominiums' ORDER BY a.id
              ) END AS "condominiumIds",
              ARRAY(SELECT h.unit_id::text ${HOME}) AS "unitIds",
              (SELECT x.condominium_id::text ${HOME} ORDER BY h.starts_at DESC LIMIT 1) AS "homeCondoId", u.name AS "userName", u.email AS "userEmail"
         FROM push_subscriptions s JOIN users u ON u.id = s.user_id
        WHERE u.active AND ${where}`,
      params,
    );
  }

  /** Devolve o motivo da falha, ou null se o serviço de push aceitou. */
  private async send(row: Row, msg: PushMessage): Promise<string | null> {
    const { urgent, ...payload } = msg;
    try {
      await webpush.sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, JSON.stringify(payload), {
        vapidDetails: { subject: this.config.get<string>('push.contact')!, ...(await this.keys()) },
        TTL: TTL_SECONDS,
        urgency: urgent ? 'high' : 'normal',
        timeout: 10_000,
      });
      await this.subs.update(row.id, { lastSentAt: new Date(), lastError: null });
      return null;
    } catch (e) {
      const status = (e as { statusCode?: number }).statusCode;
      const reason = status ? `HTTP ${status}` : e instanceof Error ? e.message : String(e);
      // Aplicativo removido ou permissão retirada: o endereço não volta a valer.
      if (status === 404 || status === 410) {
        await this.subs.delete(row.id);
        return 'Aplicativo removido ou permissão retirada neste aparelho';
      }
      this.logger.warn(`Aviso não entregue ao serviço de push: ${reason}`);
      await this.subs.update(row.id, { lastError: reason.slice(0, 500) });
      return reason;
    }
  }
}
