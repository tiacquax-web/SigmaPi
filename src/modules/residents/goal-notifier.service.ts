import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { forEachTenant } from '../../common/tenancy/tenant-db.js';
import { withClusterLock } from '../../common/utils/cluster-lock.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { PushService } from '../mobile/push.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { esc, fmtNum, kpis, layout, textVersion, unitOf } from '../notifications/templates.js';
import { PortalService } from './portal.service.js';
import { UnitResident } from './unit-resident.entity.js';

const NAME = { water: 'água', gas: 'gás', energy: 'energia' } as const;

/**
 * Meta de consumo: avisa quem criou a meta quando a previsão passa dela e quando o consumo passa.
 * No máximo um aviso de cada por ciclo, no celular ou, sem aparelho ligado, por e-mail.
 */
@Injectable()
export class GoalNotifierService {
  private readonly logger = new Logger(GoalNotifierService.name);

  constructor(
    @InjectRepository(UnitResident) private readonly repo: Repository<UnitResident>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly portal: PortalService,
    private readonly push: PushService,
    private readonly notifications: NotificationsService,
  ) {}

  @Cron('0 9 * * *', { timeZone: APP_TIMEZONE })
  async run() {
    await withClusterLock(this.db, 'sigmapi:resident-goals', () => forEachTenant(this.db, () => this.checkAll(), this.logger));
  }

  async checkAll(now = new Date()) {
    const rows = await this.repo
      .createQueryBuilder('r')
      .innerJoin('users', 'u', 'u.id = r.user_id AND u.active')
      .where(`r.accepted_at IS NOT NULL AND r.goals <> '{}'::jsonb AND (r.ends_at IS NULL OR r.ends_at > now())`)
      .getMany();
    for (const r of rows) {
      try {
        await this.check(r, now);
      } catch (e) {
        this.logger.error(`Meta de consumo de ${r.id} falhou: ${e}`);
      }
    }
  }

  private async check(row: UnitResident, now: Date) {
    const stay = await this.portal.load(row);
    for (const u of await this.portal.utilities(stay, now)) {
      if (!u.goal || u.goal.status === 'ok') continue;
      const cycle = u.cycle.from.toISOString();
      const last = row.goalNotices?.[u.utility];
      if (last?.cycle === cycle && (last.level === 'over' || last.level === u.goal.status)) continue;
      const level = u.goal.status;
      // Previsão só pela média não diz nada sobre este ciclo: espera o ritmo atual.
      if (level === 'forecast' && u.forecast?.basis !== 'ritmo') continue;
      const v = (x: number | null) => `${fmtNum(x, 1)} ${unitOf(u.unit)}`;
      const title = level === 'over' ? `Meta de ${NAME[u.utility]} ultrapassada` : `Consumo de ${NAME[u.utility]} acima da meta`;
      const body = level === 'over' ? `A unidade ${stay.unit.label} já usou ${v(u.consumption)} neste ciclo. A sua meta é ${v(u.goal.value)}.` : `No ritmo atual, a unidade ${stay.unit.label} chega a ${v(u.forecast!.volume)} no fim do ciclo. A sua meta é ${v(u.goal.value)}.`;
      let delivered = (await this.push.notifyUser(row.userId!, stay.unit.condominiumId, 'resident.goal', { title, body, tag: `meta-${row.id}-${u.utility}`, url: '/morador' })) > 0;
      if (!delivered && row.email) {
        const status = await this.notifications.sendCondoMail(
          'resident.goal',
          stay.unit.condominiumId,
          { email: row.email, name: row.name },
          `${title} · %%BRAND_NAME%%`,
          layout(title, `${esc(stay.condo.name)} · Unidade ${esc(stay.unit.label)}`, `${kpis([{ label: 'Consumo até agora', value: v(u.consumption) }, ...(u.forecast ? [{ label: 'Previsão do ciclo', value: v(u.forecast.volume) }] : []), { label: 'Sua meta', value: v(u.goal.value) }])}<p style="font-size:15px">${esc(body)}</p><p style="color:#5f6368;font-size:13px">Você recebe este aviso porque criou uma meta. Para parar, apague a meta na área do morador.</p>`),
          textVersion(title, [body, '', 'Para parar de receber, apague a meta na área do morador.']),
        );
        delivered = status === 'sent';
      }
      if (delivered) await this.db.query(`UPDATE unit_residents SET goal_notices = goal_notices || jsonb_build_object($2::text, $3::jsonb) WHERE id = $1`, [row.id, u.utility, JSON.stringify({ cycle, level })]);
    }
  }
}
