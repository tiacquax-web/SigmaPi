import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { BrandingService } from '../branding/branding.service.js';
import { CondominiumsService } from '../condominiums/condominiums.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { esc, kpis, layout, textVersion } from '../notifications/templates.js';
import { Actor, BillingService } from './billing.service.js';
import { baseName, BillingDoc, brl, chargedUnit, dayBr, fileSlug, fillText, measuredUnit, num, periodBr, refBr, SERVICE } from './documents/doc-model.js';
import { exportFile, exportRows } from './documents/export-file.js';
import { slipsPdf } from './documents/slip-pdf.js';
import { billingSpreadsheet } from './documents/spreadsheet.js';
import type { TemplateDto } from './dto/billing.dto.js';
import { BillingCycle, BillingLine, DEFAULT_BILLING_SETTINGS } from './entities/billing.entities.js';

export interface FileOut {
  name: string;
  contentType: string;
  content: Buffer;
}

const PDF = 'application/pdf';
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Filipetas, planilha e arquivo da administradora de um fechamento, e o envio por e-mail. */
@Injectable()
export class BillingDocumentsService {
  private readonly logger = new Logger(BillingDocumentsService.name);
  /** Fechamentos com envio em andamento neste processo. */
  private readonly sending = new Set<string>();

  constructor(
    private readonly billing: BillingService,
    private readonly condos: CondominiumsService,
    private readonly branding: BrandingService,
    private readonly notifications: NotificationsService,
    @InjectRepository(BillingLine) private readonly lines: Repository<BillingLine>,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  private async load(cycleId: string, actor?: Actor, historySince?: Date): Promise<BillingDoc> {
    const cycle = await this.billing.cycle(cycleId, actor);
    const [brand, condo, lines, template, history] = await Promise.all([
      this.branding.forCondominium(cycle.condominiumId),
      this.condos.get(cycle.condominiumId),
      this.billing.sortedLines(cycleId),
      this.billing.template(cycle.condominiumId),
      this.billing.unitHistory(cycle, historySince),
    ]);
    return { brand, condominium: { name: condo.name, externalCode: condo.externalCode }, cycle, lines, template: template.resolved, history };
  }

  async spreadsheet(cycleId: string, actor?: Actor): Promise<FileOut> {
    const d = await this.load(cycleId, actor);
    return { name: `calculo-${baseName(d)}.xlsx`, contentType: XLSX, content: billingSpreadsheet(d, await this.branding.logoImage(d.brand)) };
  }

  async slips(cycleId: string, actor?: Actor): Promise<FileOut> {
    const d = await this.load(cycleId, actor);
    return { name: `filipetas-${baseName(d)}.pdf`, contentType: PDF, content: await slipsPdf(d, await this.branding.logoImage(d.brand)) };
  }

  async slip(cycleId: string, lineId: string, actor?: Actor, historySince?: Date): Promise<FileOut> {
    const d = await this.load(cycleId, actor, historySince);
    const line = d.lines.find((l) => l.id === lineId && !l.unit.common);
    if (!line) throw new NotFoundException('Unidade não encontrada neste fechamento');
    return this.slipOf(d, line, await this.branding.logoImage(d.brand));
  }

  private async slipOf(d: BillingDoc, line: BillingLine, logo: Awaited<ReturnType<BrandingService['logoImage']>>): Promise<FileOut> {
    return { name: `filipeta-${baseName(d)}-${fileSlug(line.unit.label)}.pdf`, contentType: PDF, content: await slipsPdf({ ...d, lines: [line] }, logo, 1) };
  }

  async exportFile(cycleId: string, actor?: Actor): Promise<FileOut> {
    const d = await this.load(cycleId, actor);
    return this.exportOf(d);
  }

  private exportOf(d: BillingDoc): FileOut {
    try {
      const f = exportFile(d);
      return { name: `administradora-${baseName(d)}.${f.extension}`, contentType: f.contentType, content: f.content };
    } catch (e) {
      if (e instanceof RangeError) throw new BadRequestException(e.message);
      throw e;
    }
  }

  /** Prévia do arquivo da administradora: último fechamento do condomínio ou, sem nenhum, dados de exemplo. */
  async previewExport(condominiumId: string, dto: TemplateDto) {
    const [brand, condo, { resolved }, cycles] = await Promise.all([this.branding.forCondominium(condominiumId), this.condos.get(condominiumId), this.billing.template(condominiumId), this.billing.list(condominiumId)]);
    const template = { ...resolved, ...Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)) } as BillingDoc['template'];
    const last = cycles.find((c) => c.status === 'fechado');
    const d = last ? { ...(await this.load(last.id)), template } : { ...sampleDoc({ ...template, slipsPerPage: 3 }, brand, condo.name), template };
    if (!last) d.condominium.externalCode = condo.externalCode;
    try {
      const rows = exportRows(d);
      const show = (template.exportHeader && template.exportFormat !== 'fixo' ? 1 : 0) + (template.exportFormat === 'fixo' ? 0 : template.exportIntro.length) + 5;
      return { sample: !last, reference: d.cycle.reference, total: d.lines.filter((l) => !l.unit.common).length, rows: rows.slice(0, show).map((r) => r.map((c) => (c === null ? '' : String(c)))), error: null };
    } catch (e) {
      if (e instanceof RangeError) return { sample: !last, reference: d.cycle.reference, total: 0, rows: [], error: e.message };
      throw e;
    }
  }

  /** Prévia da filipeta com dados de exemplo e o modelo que está sendo editado. */
  async preview(condominiumId: string | null, dto: TemplateDto): Promise<FileOut> {
    const [brand, condo, { resolved }] = await Promise.all([this.branding.forCondominium(condominiumId), condominiumId ? this.condos.get(condominiumId) : null, this.billing.template(condominiumId)]);
    const d = sampleDoc({ ...resolved, ...Object.fromEntries(Object.entries(dto).filter(([, v]) => v !== undefined)) }, brand, condo?.name ?? 'Condomínio Exemplo');
    return { name: 'modelo-filipeta.pdf', contentType: PDF, content: await slipsPdf(d, await this.branding.logoImage(brand)) };
  }

  // ------------------------------------------------------------ e-mail
  private async assertCanSend(cycle: BillingCycle) {
    if (cycle.status !== 'fechado') throw new ConflictException('Feche o ciclo antes de enviar');
    if (!(await this.notifications.emailReady())) throw new BadRequestException('O envio ainda não está configurado. Veja em Configuração › E-mail de envio');
  }

  /**
   * Envia a filipeta em PDF para o e-mail de cada unidade, em segundo plano. Quem já recebeu
   * só recebe de novo com `resend`. A situação de cada envio fica na linha da unidade.
   */
  async sendSlips(cycleId: string, opts: { lineIds?: string[]; resend?: boolean }, actor?: Actor) {
    const d = await this.load(cycleId);
    await this.assertCanSend(d.cycle);
    if (this.sending.has(cycleId)) throw new ConflictException('Já há um envio em andamento para este fechamento');
    this.sending.add(cycleId);
    let started = false;
    try {
      // E-mail atual do cadastro: a unidade pode ter trocado de responsável depois do fechamento.
      const emails = new Map((await this.condos.listUnits(d.cycle.condominiumId)).map((u) => [u.id, u.email]));
      const wanted = d.lines.filter((l) => !l.unit.common && (!opts.lineIds || opts.lineIds.includes(l.id)));
      const pending = wanted.filter((l) => opts.resend || l.emailStatus !== 'sent');
      const queue = pending.map((l) => ({ line: l, email: emails.get(l.unitId)?.trim() || null })).filter((x): x is { line: BillingLine; email: string } => !!x.email);
      const result = { queued: queue.length, withoutEmail: pending.length - queue.length, alreadySent: wanted.length - pending.length };
      if (!queue.length) return result;
      await this.db.query(`UPDATE billing_lines SET email_status = 'sending', email_detail = NULL WHERE id = ANY($1::uuid[])`, [queue.map((x) => x.line.id)]);
      started = true;
      void this.deliver(d, queue, actor)
        .catch((e) => this.logger.error(`Envio das filipetas ${cycleId} interrompido: ${e}`))
        .finally(() => this.sending.delete(cycleId));
      return result;
    } finally {
      if (!started) this.sending.delete(cycleId);
    }
  }

  isSending(cycleId: string) {
    return this.sending.has(cycleId);
  }

  private async deliver(d: BillingDoc, queue: { line: BillingLine; email: string }[], actor?: Actor) {
    const logo = await this.branding.logoImage(d.brand);
    let sent = 0;
    for (const { line, email } of queue) {
      let status: 'sent' | 'failed' = 'failed';
      let detail: string | null = 'O servidor de e-mail recusou. Veja o Histórico de envios.';
      try {
        const file = await this.slipOf(d, line, logo);
        const subject = fillText(d.template.emailSubject, d, line);
        const message = fillText(d.template.emailMessage, d, line);
        const rows = [
          { label: 'Valor', value: brl(line.total) },
          { label: 'Consumo', value: `${num(line.consumption)} ${measuredUnit(d.cycle)}` },
          ...(d.cycle.dueDate ? [{ label: 'Vencimento', value: dayBr(d.cycle.dueDate) }] : []),
        ];
        const html = layout(d.template.slipTitle, `${esc(d.condominium.name)} · Unidade ${esc(line.unit.label)}`, `<p style="font-size:15px;white-space:pre-line">${esc(message)}</p>${kpis(rows)}<p style="color:#5f6368;font-size:13px">O demonstrativo completo está anexo em PDF.</p>`);
        const r = await this.notifications.mail('billing.slip', d.cycle.condominiumId, { email, name: line.unit.responsibleName }, subject, html, textVersion(subject, [message, '', ...rows.map((x) => `${x.label}: ${x.value}`)]), [{ filename: file.name, content: file.content, contentType: PDF }]);
        if (r === 'sent') {
          status = 'sent';
          detail = null;
          sent++;
        }
      } catch (e) {
        detail = e instanceof Error ? e.message : String(e);
      }
      await this.lines.update({ id: line.id }, { emailStatus: status, emailTo: email, emailDetail: detail, emailAt: new Date() });
    }
    await this.billing.logSent(d.cycle.id, actor, `Filipetas por e-mail: ${sent} de ${queue.length} enviadas`);
  }

  /** Planilha, filipetas e arquivo de importação para os responsáveis escolhidos (administradora, síndico). */
  async sendToManagers(cycleId: string, contactIds: string[], actor?: Actor) {
    const d = await this.load(cycleId);
    await this.assertCanSend(d.cycle);
    const contacts = (await this.condos.listContacts(d.cycle.condominiumId)).filter((c) => contactIds.includes(c.id) && c.email);
    if (!contacts.length) throw new BadRequestException('Escolha pelo menos um responsável com e-mail');
    const logo = await this.branding.logoImage(d.brand);
    const exp = this.exportOf(d);
    const attachments = [
      { filename: `calculo-${baseName(d)}.xlsx`, content: billingSpreadsheet(d, logo), contentType: XLSX },
      { filename: `filipetas-${baseName(d)}.pdf`, content: await slipsPdf(d, logo), contentType: PDF },
      { filename: exp.name, content: exp.content, contentType: exp.contentType },
    ];
    const T = d.cycle.totals;
    const subject = `Cobrança individual de ${SERVICE[d.cycle.utility].toLowerCase()} · ${refBr(d.cycle.reference)} · ${d.condominium.name}`;
    const rows = [
      { label: 'Total das unidades', value: brl(T.charged ?? 0) },
      { label: 'Consumo das unidades', value: `${num(T.unitsVolume)} ${chargedUnit(d.cycle)}` },
      ...(T.billAmount != null ? [{ label: 'Conta da concessionária', value: brl(T.billAmount) }] : []),
    ];
    const html = layout('Cobrança individual fechada', `${esc(d.condominium.name)} · ${esc(periodBr(d.cycle))}`, `${kpis(rows)}<p style="font-size:14px">Seguem anexos a planilha do cálculo, as filipetas das unidades e o arquivo para o sistema da administradora.</p>`);
    const emails: { to: string; status: string }[] = [];
    for (const c of contacts) emails.push({ to: c.email!, status: await this.notifications.mail('billing.report', d.cycle.condominiumId, { email: c.email!, name: c.name }, subject, html, textVersion(subject, rows.map((r) => `${r.label}: ${r.value}`)), attachments) });
    await this.billing.logSent(cycleId, actor, `Planilha, filipetas e arquivo para ${emails.filter((e) => e.status === 'sent').map((e) => e.to).join(', ') || 'ninguém (falhou)'}`);
    return { emails };
  }
}

/** Unidade fictícia para a prévia do modelo. */
export function sampleDoc(template: BillingDoc['template'], brand: BillingDoc['brand'], condominium: string): BillingDoc {
  const cycle = {
    id: 'exemplo', condominiumId: '', utility: 'water', reference: '2026-11', from: new Date('2026-11-01T03:00:00Z'), to: new Date('2026-12-01T03:00:00Z'), dueDate: '2026-12-10', status: 'fechado',
    bill: { total: 2150.4, volume: 210, number: '000123' }, totals: {}, errors: [], history: [], revision: 1, closedAt: new Date(), closedBy: null,
    snapshot: { settings: { ...DEFAULT_BILLING_SETTINGS, chargedUnit: 'm³' }, tariff: null, measuredUnit: 'm³' },
  } as unknown as BillingCycle;
  const units: [string, string, number, number][] = [['101', 'Maria Exemplo', 12.48, 127.8], ['102', 'João Exemplo', 8.1, 82.94], ['103', 'Ana Exemplo', 15.02, 153.8]];
  const lines = units.slice(0, template.slipsPerPage).map(([number, name, v, amount], i) => ({
    id: String(i), unitId: String(i), unit: { label: `Torre A · ${number}`, block: 'Torre A', number, externalCode: null, responsibleName: name, email: null, common: false, idealFraction: null },
    meters: [{ meterId: 'm', code: `HD-00${i + 1}234`, unit: 'm3', initial: 342.12, initialAt: '2026-11-01T02:50:00Z', final: Math.round((342.12 + v) * 1000) / 1000, finalAt: '2026-12-01T02:50:00Z', consumption: v, source: 'leitura', situation: 'ok', closing: { value: 0, estimated: false } }],
    overrides: {}, adjustment: null, consumption: v, total: Math.round((amount + 18.35) * 100) / 100,
    amounts: { chargedVolume: v, consumption: amount, difference: 14.85, fee: 3.5, adjustment: 0, breakdown: [{ label: 'Consumo', quantity: v, unitPrice: 10.24, amount }, { label: 'Rateio da diferença da conta (área comum)', quantity: null, unitPrice: null, amount: 14.85 }, { label: 'Taxa de leitura', quantity: null, unitPrice: null, amount: 3.5 }] },
  })) as unknown as BillingLine[];
  const months = ['2026-06', '2026-07', '2026-08', '2026-09', '2026-10', '2026-11'];
  return { brand, condominium: { name: condominium, externalCode: null }, cycle, lines, template, history: new Map(lines.map((l) => [l.unitId, months.map((reference, i) => ({ reference, consumption: i === 5 ? l.consumption! : Math.round(l.consumption! * [0.9, 1.1, 0.85, 1.05, 0.95][i] * 10) / 10 }))])) };
}
