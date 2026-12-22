import { Injectable, NotFoundException } from '@nestjs/common';
import { EventEmitter2, OnEvent } from '@nestjs/event-emitter';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository, IsNull } from 'typeorm';
import { AlertSeverity, AlertStatus } from '../../common/enums.js';
import { AlertEvent, Events, MeterReplacedEvent } from '../../common/events.js';
import { AcknowledgeAlertDto, AlertQueryDto, CreateAlertRuleDto, UpdateAlertRuleDto } from './dto/alert.dto.js';
import { AlertRule } from './entities/alert-rule.entity.js';
import { Alert } from './entities/alert.entity.js';

@Injectable()
export class AlertsService {
  constructor(
    @InjectRepository(AlertRule) private readonly rules: Repository<AlertRule>,
    @InjectRepository(Alert) private readonly alerts: Repository<Alert>,
    private readonly events: EventEmitter2,
  ) {}

  // ---- Regras ----
  listRules() {
    return this.rules.find({ order: { createdAt: 'ASC' } });
  }

  async getRule(id: string) {
    const r = await this.rules.findOne({ where: { id } });
    if (!r) throw new NotFoundException('Regra não encontrada');
    return r;
  }

  createRule(dto: CreateAlertRuleDto) {
    return this.rules.save(this.rules.create({ ...dto, notify: dto.notify ?? {} }));
  }

  async updateRule(id: string, dto: UpdateAlertRuleDto) {
    return this.rules.save(Object.assign(await this.getRule(id), dto));
  }

  async removeRule(id: string) {
    await this.rules.delete(id);
  }

  enabledRules() {
    return this.rules.find({ where: { enabled: true } });
  }

  // ---- Ocorrências ----
  async list(q: AlertQueryDto) {
    const [items, total] = await this.alerts.findAndCount({
      where: { status: q.status, severity: q.severity, deviceId: q.deviceId },
      order: { triggeredAt: 'DESC' },
      take: q.limit,
      skip: q.offset,
    });
    return { total, items };
  }

  async get(id: string) {
    const a = await this.alerts.findOne({ where: { id } });
    if (!a) throw new NotFoundException('Alerta não encontrado');
    return a;
  }

  /** Alerta ativo da regra para o dispositivo (ou, com deviceId nulo, para o condomínio). */
  findActive(ruleId: string, deviceId: string | null, condominiumId?: string | null) {
    return this.alerts.findOne({
      where: {
        ruleId,
        deviceId: deviceId ?? IsNull(),
        ...(deviceId ? {} : { condominiumId: condominiumId ?? IsNull() }),
        status: In([AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED]),
      },
    });
  }

  async open(rule: AlertRule, deviceId: string | null, value: number | null, message: string, at: Date, condominiumId: string | null = rule.condominiumId) {
    const alert = await this.alerts.save(
      this.alerts.create({
        ruleId: rule.id,
        deviceId,
        condominiumId,
        severity: rule.severity ?? AlertSeverity.WARNING,
        status: AlertStatus.OPEN,
        message,
        value,
        triggeredAt: at,
      }),
    );
    this.events.emit(Events.ALERT_OPENED, { alert: this.toEvent(alert), rule });
    return alert;
  }

  /**
   * Registra um alarme vindo do provedor. Se já houver um alerta ativo com o mesmo
   * código para o dispositivo, não duplica.
   */
  async openFromProvider(input: {
    deviceId: string;
    code: string;
    severity: AlertSeverity;
    message: string;
    at: Date;
    /**
     * Alarme que o provedor repete a cada consulta (ex.: alarmes "do dia" da SPC Manager):
     * se já existir um alerta deste dispositivo/código com o mesmo horário, em qualquer
     * situação, não abre outro, para um alerta encerrado não voltar na próxima coleta.
     */
    oncePerOccurrence?: boolean;
  }): Promise<Alert | null> {
    if (input.oncePerOccurrence) {
      const seen = await this.alerts.findOne({
        where: { deviceId: input.deviceId, code: input.code, source: 'provider', triggeredAt: input.at },
        select: { id: true },
      });
      if (seen) return null;
    }
    const active = await this.alerts.findOne({
      where: {
        deviceId: input.deviceId,
        code: input.code,
        source: 'provider',
        status: In([AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED]),
      },
    });
    if (active) return null;
    const alert = await this.alerts.save(
      this.alerts.create({
        ruleId: null,
        deviceId: input.deviceId,
        source: 'provider',
        code: input.code,
        severity: input.severity,
        status: AlertStatus.OPEN,
        message: input.message,
        value: null,
        triggeredAt: input.at,
      }),
    );
    this.events.emit(Events.ALERT_OPENED, { alert: this.toEvent(alert), rule: null });
    return alert;
  }

  /**
   * O provedor informou que o alarme normalizou: encerra o alerta aberto com este código. Usado
   * com códigos únicos por ocorrência (ex.: metam_<uuid>), que valem para qualquer dispositivo
   * (o alerta pode ter sido aberto no equipamento e normalizado já ligado ao sensor).
   */
  async resolveFromProvider(code: string): Promise<boolean> {
    const active = await this.alerts.find({
      where: { code, source: 'provider', status: In([AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED]) },
    });
    for (const alert of active) {
      alert.status = AlertStatus.RESOLVED;
      alert.resolvedAt = new Date();
      await this.saveAndEmit(alert);
    }
    return active.length > 0;
  }

  async acknowledge(id: string, dto: AcknowledgeAlertDto) {
    const alert = await this.get(id);
    if (alert.status !== AlertStatus.OPEN) return alert;
    alert.status = AlertStatus.ACKNOWLEDGED;
    alert.acknowledgedAt = new Date();
    alert.acknowledgedBy = dto.by ?? null;
    return this.saveAndEmit(alert);
  }

  async resolve(id: string) {
    const alert = await this.get(id);
    if (alert.status === AlertStatus.RESOLVED) return alert;
    alert.status = AlertStatus.RESOLVED;
    alert.resolvedAt = new Date();
    return this.saveAndEmit(alert);
  }

  /** Medidor retirado não volta a comunicar: os alertas dele não têm mais o que resolver. */
  @OnEvent(Events.METER_REPLACED, { async: true })
  async onMeterReplaced(e: MeterReplacedEvent): Promise<void> {
    if (!e.retiredDeviceId) return;
    const active = await this.alerts.find({ where: { deviceId: e.retiredDeviceId, status: In([AlertStatus.OPEN, AlertStatus.ACKNOWLEDGED]) } });
    for (const alert of active) await this.resolve(alert.id);
  }

  private async saveAndEmit(alert: Alert) {
    const saved = await this.alerts.save(alert);
    this.events.emit(Events.ALERT_UPDATED, { alert: this.toEvent(saved) });
    return saved;
  }

  toEvent(a: Alert): AlertEvent {
    return {
      id: a.id,
      ruleId: a.ruleId,
      deviceId: a.deviceId,
      condominiumId: a.condominiumId ?? null,
      severity: a.severity,
      status: a.status,
      source: a.source,
      code: a.code,
      message: a.message,
      value: a.value,
      triggeredAt: a.triggeredAt,
    };
  }
}
