import { Injectable, Logger, OnApplicationBootstrap } from '@nestjs/common';
import { BrandingService } from '../branding/branding.service.js';
import { DOC_MIME, DocumentsService } from '../branding/documents/documents.service.js';
import { fileSlug } from '../branding/documents/document.js';
import { forEachTenant } from '../../common/tenancy/tenant-db.js';
import { ConfigService } from '@nestjs/config';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { SchedulerRegistry } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { CronJob } from 'cron';
import { DataSource, Repository } from 'typeorm';
import { AlertEvent, Events } from '../../common/events.js';
import { withClusterLock } from '../../common/utils/cluster-lock.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { startOfLocalDay } from '../../common/utils/zoned.js';
import { AlertRule } from '../alerts/entities/alert-rule.entity.js';
import { CondoContextService } from '../condominiums/condo-context.service.js';
import { CondominiumsService } from '../condominiums/condominiums.service.js';
import { Condominium, resolveCondoSettings } from '../condominiums/entities/condominium.entity.js';
import { InsightsService } from '../insights/insights.service.js';
import { ReservoirsService } from '../reservoirs/reservoirs.service.js';
import { consumptionDocument } from '../condominiums/consumption-document.js';
import { NotificationLogService } from './log/notification-log.service.js';
import { MailAttachment, MailerService } from './mailer.service.js';
import { applyBrand, esc, fmtDate, fmtNum, kpis, layout, LOGO_CID, section, table, textVersion, unitOf } from './templates.js';

const UTILITY: Record<string, string> = { water: 'água', energy: 'energia', gas: 'gás' };
const SEV = { critical: 'Crítico', warning: 'Atenção', info: 'Informativo' } as Record<string, string>;
const STATUS = { ok: 'OK', parcial: 'Parcial', sem_leituras: 'Sem leituras', virada: 'Conferir (virada)' } as Record<string, string>;

interface Recipient {
  email: string;
  name: string | null;
}

/**
 * Avisos do SigmaPi:
 * - alertas na hora para síndico/administradora (e para a unidade, se o condomínio enviar por e-mail);
 * - resumo diário do condomínio e suspeitas de vazamento (e-mail + webhooks para o sistema de gestão);
 * - relatório de consumo do período (rateio) com PDF e Excel anexos.
 */
/** Responsável que escolheu receber só alertas de reservatório (ou só de consumo) não recebe os demais. */
export function wantsAlert(topics: string | null | undefined, fromReservoir: boolean): boolean {
  if (topics === 'reservoirs') return fromReservoir;
  if (topics === 'meters') return !fromReservoir;
  return true;
}

@Injectable()
export class NotificationsService implements OnApplicationBootstrap {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly mailer: MailerService,
    private readonly log: NotificationLogService,
    private readonly context: CondoContextService,
    private readonly condos: CondominiumsService,
    private readonly insights: InsightsService,
    private readonly reservoirs: ReservoirsService,
    private readonly events: EventEmitter2,
    private readonly scheduler: SchedulerRegistry,
    private readonly config: ConfigService,
    @InjectRepository(Condominium) private readonly condoRepo: Repository<Condominium>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly branding: BrandingService,
    private readonly documents: DocumentsService,
  ) {}

  get digestCron() {
    return this.config.get<string>('notifications.digestCron') ?? '0 7 * * *';
  }

  onApplicationBootstrap() {
    const cron = this.digestCron;
    if (cron === 'off') return;
    const job = CronJob.from({ cronTime: cron, timeZone: APP_TIMEZONE, onTick: () => void this.runDailyDigests(), start: true });
    this.scheduler.addCronJob('condo-digest', job);
    this.logger.log(`Resumo diário dos condomínios agendado: "${cron}" (${APP_TIMEZONE})`);
  }

  emailReady(): Promise<boolean> {
    return this.mailer.ready();
  }

  /** Envia com a marca do condomínio (ou da empresa) e registra no histórico de envios. */
  async mail(...args: Parameters<NotificationsService['deliver']>) {
    return (await this.deliver(...args)).status;
  }

  private async deliver(kind: string, condominiumId: string | null, to: Recipient, subject: string, html: string, text: string, attachments: MailAttachment[] = []) {
    let status: 'sent' | 'failed' | 'skipped';
    let detail: string | null = null;
    const brand = await this.branding.forCondominium(condominiumId);
    // Logo dentro do próprio e-mail: imagem em data URL é bloqueada e por link só aparece se o leitor liberar.
    const logo = await this.branding.logoImage(brand);
    if (logo) attachments = [...attachments, { filename: `logo.${logo.format}`, content: logo.data, contentType: `image/${logo.format}`, cid: LOGO_CID }];
    subject = applyBrand(subject, brand, false);
    html = applyBrand(html, brand, true, logo);
    text = applyBrand(text, brand, false);
    try {
      status = await this.mailer.send({ to: to.email, subject, html, text, attachments }, { name: brand.emailFromName, replyTo: brand.supportEmail });
      if (status === 'skipped') detail = 'O e-mail de envio ainda não foi configurado';
    } catch (e) {
      status = 'failed';
      detail = e instanceof Error ? e.message : String(e);
      this.logger.warn(`Falha ao enviar e-mail para ${to.email}: ${detail}`);
    }
    await this.log.record({ channel: 'email', kind, recipient: to.email, recipientName: to.name, subject, status, detail, condominiumId });
    return { status, detail };
  }

  private dedupe(list: (Recipient | null)[]): Recipient[] {
    const seen = new Set<string>();
    return list.filter((r): r is Recipient => {
      if (!r?.email) return false;
      const k = r.email.trim().toLowerCase();
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  // ------------------------------------------------------------ alertas
  @OnEvent(Events.ALERT_OPENED, { async: true })
  async onAlertOpened({ alert, rule }: { alert: AlertEvent; rule: AlertRule | null }) {
    try {
      const ctx = await this.context.forAlert(alert);
      const recipients = this.dedupe([
        ...(rule?.notify?.emails ?? []).map((email) => ({ email, name: null })),
        ...ctx.contacts.filter((c) => c.notifyAlerts && c.email && wantsAlert(c.alertTopics, !!ctx.reservoir)).map((c) => ({ email: c.email!, name: c.name })),
        ctx.condominium?.unitNotifications === 'email' && ctx.unit?.notifyAlerts && ctx.unit.email
          ? { email: ctx.unit.email, name: ctx.unit.responsibleName }
          : null,
      ]);
      if (!recipients.length) return;
      const where = [ctx.condominium?.name, ctx.unit ? `Unidade ${ctx.unit.label}` : ctx.reservoir?.name].filter(Boolean).join(' · ');
      const subject = `[${SEV[alert.severity] ?? alert.severity}] ${alert.message}`;
      const html = layout(
        'Novo alerta',
        (where ? esc(where) : '%%BRAND_NAME%%'),
        `${kpis([
          { label: 'Severidade', value: SEV[alert.severity] ?? alert.severity, tone: alert.severity === 'critical' ? 'red' : undefined },
          { label: 'Quando', value: fmtDate(alert.triggeredAt) },
          ...(alert.value !== null ? [{ label: 'Valor medido', value: fmtNum(alert.value) }] : []),
        ])}<p style="font-size:15px">${esc(alert.message)}</p>${ctx.meter ? `<p style="color:#5f6368;font-size:13px">Medidor ${esc(ctx.meter.code)} · ${esc(ctx.meter.name)}</p>` : ''}${
          ctx.reservoir
            ? `<p style="color:#5f6368;font-size:13px">Reservatório ${esc(ctx.reservoir.name)} · ${fmtNum(ctx.reservoir.capacityLiters)} L · faixa normal de ${fmtNum(ctx.reservoir.minLevelPercent)}% a ${fmtNum(ctx.reservoir.maxLevelPercent)}%</p>`
            : ''
        }`,
      );
      const text = textVersion('Novo alerta', [where, alert.message, `Quando: ${fmtDate(alert.triggeredAt)}`]);
      for (const r of recipients) await this.mail(Events.ALERT_OPENED, ctx.condominium?.id ?? null, r, subject, html, text);
    } catch (e) {
      this.logger.error(`Falha ao avisar alerta ${alert.id}: ${e}`);
    }
  }

  // ------------------------------------------------------------ resumo diário
  async buildDigest(condominiumId: string, now = new Date()) {
    const condo = await this.condos.get(condominiumId);
    const settings = resolveCondoSettings(condo.settings);
    const sec = settings.digest;
    const from = startOfLocalDay(now, APP_TIMEZONE, 1);
    const to = startOfLocalDay(now, APP_TIMEZONE, 0);
    const units = await this.condos.listUnits(condominiumId);
    const meterIds = units.flatMap((u) => u.meters.map((m) => m.id));
    const none = Promise.resolve([] as never[]);
    const [consumption, leaksAll, anomaliesAll, reservoirsAll] = await Promise.all([
      this.condos.condoConsumption(condominiumId, undefined, from, to),
      sec.leaks && meterIds.length ? this.insights.leakSuspects(3, settings.leakMinLitersPerHour / 1000, meterIds) : none,
      sec.anomalies && meterIds.length ? this.insights.consumptionAnomalies(1 + settings.anomalyHighPercent / 100, settings.anomalyLowPercent / 100, meterIds) : none,
      sec.reservoirs ? this.reservoirs.listWithState() : none,
    ]);
    const unitByMeter = new Map(units.flatMap((u) => u.meters.map((m) => [m.id, u] as const)));
    const ctxUnit = (meterId: string) => {
      const u = unitByMeter.get(meterId);
      return u ? { id: u.id, label: u.label, externalCode: u.externalCode, responsibleName: u.responsibleName, email: u.email, phone: u.phone } : null;
    };
    const leaks = leaksAll.filter((l) => unitByMeter.has(l.meterId)).map((l) => ({ ...l, measurementUnit: l.unit, unit: ctxUnit(l.meterId) }));
    const anomalies = anomaliesAll.filter((a) => unitByMeter.has(a.meterId)).map((a) => ({ ...a, measurementUnit: a.unit, unit: ctxUnit(a.meterId) }));
    const reservoirs = reservoirsAll
      .filter((r) => r.condominiumId === condominiumId)
      .map((r) => ({ id: r.id, name: r.name, levelPercent: r.state.levelPercent, volumeLiters: r.state.volumeLiters, status: r.state.status }));
    const deviceIds = [...units.flatMap((u) => u.meters.map((m) => m.deviceId)), ...reservoirsAll.filter((r) => r.condominiumId === condominiumId).map((r) => r.deviceId)].filter(Boolean);
    const openAlerts: { id: string; severity: string; message: string; triggered_at: Date; status: string }[] = sec.alerts
      ? await this.db.query(
          `SELECT id, severity, message, triggered_at, status FROM alerts
            WHERE status <> 'resolved' AND (device_id = ANY($1::uuid[]) OR condominium_id = $2)
            ORDER BY triggered_at DESC LIMIT 20`,
          [deviceIds, condominiumId],
        )
      : [];
    const top = [...consumption.rows].filter((r) => r.consumo !== null && !r.medidor_geral).sort((a, b) => (b.consumo ?? 0) - (a.consumo ?? 0)).slice(0, 10);
    return {
      condominium: consumption.condominium,
      sections: sec,
      settings: { leakMinLitersPerHour: settings.leakMinLitersPerHour, anomalyHighPercent: settings.anomalyHighPercent, anomalyLowPercent: settings.anomalyLowPercent },
      date: from,
      period: { from, to },
      consumption: { totals: consumption.totals, mainTotals: consumption.mainTotals, topUnits: top },
      leaks,
      anomalies,
      reservoirs,
      openAlerts,
    };
  }

  private digestEmail(d: Awaited<ReturnType<NotificationsService['buildDigest']>>) {
    const day = new Date(d.date).toLocaleDateString('pt-BR', { timeZone: APP_TIMEZONE });
    // Condomínio só com o medidor geral cadastrado: mostra o consumo dele.
    const water = d.consumption.totals.find((t) => t.tipo === 'water') ?? d.consumption.mainTotals.find((t) => t.tipo === 'water');
    const s = d.sections;
    const body =
      kpis([
        ...(s.consumption ? [{ label: 'Consumo de água no dia', value: water ? `${fmtNum(water.total)} m³` : '—' }] : []),
        ...(s.leaks ? [{ label: 'Suspeitas de vazamento', value: String(d.leaks.length), tone: d.leaks.length ? ('red' as const) : undefined }] : []),
        ...(s.alerts ? [{ label: 'Alertas em aberto', value: String(d.openAlerts.length), tone: d.openAlerts.length ? ('red' as const) : undefined }] : []),
      ]) +
      (d.leaks.length
        ? section(
            'Suspeita de vazamento (consumo contínuo de madrugada)',
            table(['Unidade', 'Medidor', 'Perda estimada/dia'], d.leaks.map((l) => [l.unit?.label ?? l.name, l.code, `${fmtNum(l.estimatedDailyLoss * 1000, 0)} L`]), [2]),
          )
        : '') +
      (d.anomalies.length
        ? section('Consumo fora do padrão', table(['Unidade', 'Hoje até agora', 'Normal até esta hora', 'Variação'], d.anomalies.map((a) => [a.unit?.label ?? a.name, `${fmtNum(a.today)} ${unitOf(a.measurementUnit ?? '')}`, fmtNum(a.baseline), `${fmtNum(a.ratio)}×`]), [1, 2, 3]))
        : '') +
      (s.consumption
        ? section('Unidades que mais consumiram', table(['Unidade', 'Medidor', 'Consumo', '% do total'], d.consumption.topUnits.map((r) => [r.bloco ? `${r.bloco} · ${r.unidade}` : r.unidade, r.medidor, `${fmtNum(r.consumo)} ${unitOf(r.unidade_medida)}`, r.participacao_pct === null ? '—' : `${fmtNum(r.participacao_pct, 1)}%`]), [2, 3]))
        : '') +
      (d.reservoirs.length ? section('Reservatórios agora', table(['Reservatório', 'Nível', 'Situação'], d.reservoirs.map((r) => [r.name, r.levelPercent === null ? '—' : `${fmtNum(r.levelPercent, 0)}%`, ({ low: 'Abaixo do mínimo', high: 'Acima do máximo', normal: 'Normal', unknown: 'Sem dados' } as Record<string, string>)[r.status]]), [1])) : '') +
      (d.openAlerts.length ? section('Alertas em aberto', table(['Quando', 'Severidade', 'Alerta'], d.openAlerts.map((a) => [fmtDate(a.triggered_at), SEV[a.severity] ?? a.severity, a.message]))) : '');
    return {
      subject: `Resumo do dia ${day} · ${d.condominium.name}`,
      html: layout(`Resumo do dia ${day}`, esc(d.condominium.name), body),
      text: textVersion(`Resumo do dia ${day} · ${d.condominium.name}`, [
        `Consumo de água: ${water ? fmtNum(water.total) + ' m³' : '—'}`,
        `Suspeitas de vazamento: ${d.leaks.length}`,
        `Alertas em aberto: ${d.openAlerts.length}`,
      ]),
    };
  }

  /** Envia o resumo por e-mail aos responsáveis e os eventos para os webhooks. */
  async sendDigest(condominiumId: string) {
    const digest = await this.buildDigest(condominiumId);
    const contacts = (await this.condos.listContacts(condominiumId)).filter((c) => c.notifyDigest && c.email);
    const mail = this.digestEmail(digest);
    const results = [];
    for (const c of this.dedupe(contacts.map((c) => ({ email: c.email!, name: c.name })))) {
      results.push({ to: c.email, status: await this.mail(Events.CONDO_DIGEST, condominiumId, c, mail.subject, mail.html, mail.text) });
    }
    this.events.emit(Events.CONDO_DIGEST, digest);
    for (const leak of digest.leaks) this.events.emit(Events.LEAK_SUSPECTED, { condominium: digest.condominium, ...leak });
    return { emails: results, leaks: digest.leaks.length, webhookEvents: 1 + digest.leaks.length };
  }

  async runDailyDigests() {
    await withClusterLock(this.db, 'sigmapi:condo-digest', () =>
      forEachTenant(
        this.db,
        async () => {
          const list = await this.condoRepo.find({ where: { active: true, digestEnabled: true } });
          for (const c of list) {
            try {
              await this.sendDigest(c.id);
            } catch (e) {
              this.logger.error(`Resumo de ${c.name} falhou: ${e}`);
            }
          }
          if (list.length) this.logger.log(`Resumo diário enviado para ${list.length} condomínios`);
        },
        this.logger,
      ),
    );
  }

  // ------------------------------------------------------------ relatório de consumo (rateio)
  async sendConsumptionReport(condominiumId: string, from?: Date, to?: Date) {
    const report = await this.condos.condoConsumption(condominiumId, undefined, from, to);
    const contacts = (await this.condos.listContacts(condominiumId)).filter((c) => c.notifyDigest && c.email);
    const p = `${new Date(report.period.from).toLocaleDateString('pt-BR', { timeZone: APP_TIMEZONE })} a ${new Date(report.period.to).toLocaleDateString('pt-BR', { timeZone: APP_TIMEZONE })}`;
    const subject = `Consumo por unidade de ${p} · ${report.condominium.name}`;
    const html = layout(
      'Consumo por unidade',
      `${esc(report.condominium.name)} · ${esc(p)}`,
      kpis([
        ...report.totals.map((t) => ({ label: `Total das unidades (${UTILITY[t.tipo] ?? t.tipo})`, value: `${fmtNum(t.total)} ${unitOf(t.unidade)}` })),
        ...report.mainTotals.map((t) => ({ label: `Medidor geral (${UTILITY[t.tipo] ?? t.tipo})`, value: `${fmtNum(t.total)} ${unitOf(t.unidade)}` })),
      ]) +
        table(
          ['Unidade', 'Medidor', 'Leitura inicial', 'Leitura final', 'Consumo', '%', 'Situação'],
          report.rows.map((r) => [r.bloco ? `${r.bloco} · ${r.unidade}` : r.unidade, r.medidor_geral ? `${r.medidor} (geral)` : r.medidor, fmtNum(r.leitura_inicial, 3), fmtNum(r.leitura_final, 3), fmtNum(r.consumo, 3), r.participacao_pct === null ? '—' : fmtNum(r.participacao_pct, 1), `${STATUS[r.situacao] ?? r.situacao}${r.trocas.length ? ' (medidor trocado)' : ''}`]),
          [2, 3, 4, 5],
        ) +
        '<p style="color:#5f6368;font-size:13px">O relatório completo segue anexo em PDF e em Excel.</p>',
    );
    const doc = consumptionDocument(report);
    const file = `consumo-${fileSlug(report.condominium.name)}`;
    const attachments: MailAttachment[] = [];
    // Sem destinatário por e-mail (só webhook), não gera os arquivos.
    if (contacts.length) {
      for (const f of ['pdf', 'xlsx'] as const) attachments.push({ filename: `${file}.${f}`, content: await this.documents.table(f, doc, condominiumId), contentType: DOC_MIME[f] });
    }
    const results = [];
    for (const c of this.dedupe(contacts.map((c) => ({ email: c.email!, name: c.name })))) {
      results.push({
        to: c.email,
        status: await this.mail(Events.CONSUMPTION_REPORT, condominiumId, c, subject, html, textVersion(subject, [
            ...report.totals.map((t) => `Unidades, ${UTILITY[t.tipo] ?? t.tipo}: ${fmtNum(t.total)} ${unitOf(t.unidade)}`),
            ...report.mainTotals.map((t) => `Medidor geral, ${UTILITY[t.tipo] ?? t.tipo}: ${fmtNum(t.total)} ${unitOf(t.unidade)}`),
          ]), attachments),
      });
    }
    this.events.emit(Events.CONSUMPTION_REPORT, report);
    return { emails: results };
  }

  /** E-mail da conta do usuário (senha), com a marca da empresa atual. */
  sendAccountMail(kind: string, to: { email: string; name: string | null }, subject: string, html: string, text: string) {
    return this.mail(kind, null, to, subject, html, text);
  }

  /** E-mail para um morador, com a marca do condomínio dele. */
  sendCondoMail(kind: string, condominiumId: string, to: { email: string; name: string | null }, subject: string, html: string, text: string) {
    return this.mail(kind, condominiumId, to, subject, html, text);
  }

  async testEmail(to: string) {
    return this.deliver('test', null, { email: to, name: null }, 'Teste de e-mail de %%BRAND_NAME%%', layout('Tudo certo', 'O envio de e-mail de %%BRAND_NAME%% está funcionando.', ''), 'O envio de e-mail de %%BRAND_NAME%% está funcionando.');
  }
}
