import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'crypto';
import { DataSource, In, IsNull, Not, Repository } from 'typeorm';
import { runAsSystem, runWithTenant } from '../../common/tenancy/tenant-context.js';
import { APP_TIMEZONE } from '../../common/utils/timezone.js';
import { cycleStart, zonedMidnight } from '../../common/utils/zoned.js';
import { AccessScope } from '../auth/access.js';
import { AuthService } from '../auth/auth.service.js';
import { User } from '../auth/entities/user.entity.js';
import { BrandingService } from '../branding/branding.service.js';
import { Actor, CondominiumsService } from '../condominiums/condominiums.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { button, esc, layout, textVersion } from '../notifications/templates.js';
import { panelBase, RateLimit } from '../password-reset/reset-link.js';
import { TenantsService } from '../tenants/tenants.service.js';
import type { AcceptInviteDto, InviteAllDto, InviteResidentDto } from './dto/resident.dto.js';
import { UnitResident } from './unit-resident.entity.js';

const INVITE_DAYS = 30;
const hash = (token: string) => createHash('sha256').update(token).digest('hex');
const dateBr = (d: Date) => d.toLocaleDateString('pt-BR', { timeZone: APP_TIMEZONE });
const INVALID = 'Este convite não vale mais. Peça um novo à administração do condomínio.';

/** Meia-noite de AAAA-MM-DD, deslocada em dias. */
function dayStart(day: string, plus = 0): Date {
  const [y, m, d] = day.split('-').map(Number);
  return zonedMidnight(y, m, d + plus, APP_TIMEZONE);
}

/** Quem mora em cada unidade: convites, início e fim do acesso. */
@Injectable()
export class ResidentsService {
  private readonly checks = new RateLimit(60, 10 * 60_000);
  private readonly accepts = new RateLimit(20, 10 * 60_000);

  constructor(
    @InjectRepository(UnitResident) private readonly repo: Repository<UnitResident>,
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly condos: CondominiumsService,
    private readonly auth: AuthService,
    private readonly tenants: TenantsService,
    private readonly branding: BrandingService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  // ------------------------------------------------------------ gestor
  async list(condominiumId: string, actor: Actor) {
    const condo = await this.condos.get(condominiumId, actor);
    const units = await this.condos.listUnits(condominiumId, actor);
    const rows = units.length ? await this.repo.find({ where: { unitId: In(units.map((u) => u.id)) }, order: { startsAt: 'DESC', createdAt: 'DESC' } }) : [];
    const userIds = [...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))];
    const users = new Map((userIds.length ? await this.users.find({ where: { id: In(userIds) } }) : []).map((u) => [u.id, u]));
    const now = new Date();
    return {
      defaultSince: cycleStart(now, APP_TIMEZONE, condo.billingDay ?? 1),
      emailConfigured: await this.notifications.emailReady(),
      units: units.map((u) => ({
        id: u.id,
        label: u.label,
        responsibleName: u.responsibleName,
        email: u.email,
        phone: u.phone,
        residents: rows
          .filter((r) => r.unitId === u.id)
          .map((r) => {
            const user = r.userId ? users.get(r.userId) : undefined;
            return {
              id: r.id,
              name: user?.name ?? r.name,
              email: user?.email ?? r.email,
              phone: r.phone,
              startsAt: r.startsAt,
              endsAt: r.endsAt,
              status: r.endsAt && r.endsAt <= now ? 'ended' : r.acceptedAt ? 'active' : r.inviteExpiresAt && r.inviteExpiresAt > now ? 'invited' : 'expired',
              lastLoginAt: user?.lastLoginAt ?? null,
              /** Conta só de morador: o administrador pode gerar um link de senha. */
              userId: user?.accessScope === AccessScope.UNIT ? user.id : null,
            };
          }),
      })),
    };
  }

  async invite(unitId: string, dto: InviteResidentDto, host: string, actor: Actor) {
    const unit = await this.condos.getUnit(unitId, actor);
    const email = dto.email?.trim().toLowerCase() || null;
    const now = new Date();
    const rows = await this.repo.find({ where: { unitId } });
    const current = rows.filter((r) => !r.endsAt || r.endsAt > now);
    if (email && !dto.replaceCurrent && current.some((r) => r.email === email)) throw new ConflictException('Esta pessoa já tem acesso ou convite para a unidade');
    const start = this.startFor(rows, email, dto.since, unit.condominium?.billingDay ?? 1);
    if (dto.replaceCurrent) {
      for (const r of current) if (r.acceptedAt && r.startsAt > start) throw new BadRequestException(`Quem mora hoje na unidade está desde ${dateBr(r.startsAt)}. Escolha um dia depois disso.`);
    }
    const token = randomBytes(32).toString('base64url');
    const saved = await this.db.transaction(async (m) => {
      if (dto.replaceCurrent) {
        for (const r of current) {
          if (r.acceptedAt) await m.update(UnitResident, r.id, { endsAt: start });
          else await m.delete(UnitResident, r.id);
        }
      }
      return m.save(
        m.create(UnitResident, { unitId, name: dto.name?.trim() || null, email, phone: dto.phone?.trim() || null, startsAt: start, endsAt: null, inviteHash: hash(token), inviteExpiresAt: new Date(now.getTime() + INVITE_DAYS * 86_400_000) }),
      );
    });
    if (dto.replaceCurrent) current.forEach((r) => r.userId && this.auth.forget(r.userId));
    return this.deliver(saved, unit, token, host, !!dto.send);
  }

  /** Primeiro dia visível: nunca antes da saída de outro morador, para não mostrar o consumo dele. */
  private startFor(rows: UnitResident[], email: string | null, since: string | undefined, billingDay: number): Date {
    const now = new Date();
    const last = rows.filter((r) => r.acceptedAt && r.endsAt && r.endsAt <= now && (!email || r.email !== email)).reduce<Date | null>((d, r) => (!d || r.endsAt! > d ? r.endsAt : d), null);
    if (!since) {
      const cycle = cycleStart(now, APP_TIMEZONE, billingDay);
      return last && last > cycle ? last : cycle;
    }
    const start = dayStart(since);
    if (start > now) throw new BadRequestException('A data de início não pode ser no futuro');
    if (!last || start >= last) return start;
    // Saiu e entrou no mesmo dia: o novo começa quando o acesso do outro terminou.
    if (dayStart(since, 1) >= last) return last;
    throw new BadRequestException(`A unidade teve outro morador até ${dateBr(new Date(last.getTime() - 1))}. O início precisa ser depois disso.`);
  }

  /** Convida o responsável de cada unidade que ainda não tem morador nem convite. */
  async inviteAll(condominiumId: string, dto: InviteAllDto, host: string, actor: Actor) {
    const { units } = await this.list(condominiumId, actor);
    const out: { unitId: string; url?: string; email?: string | null; error?: string }[] = [];
    for (const u of units) {
      if (u.residents.some((r) => r.status === 'active' || r.status === 'invited')) continue;
      try {
        const r = await this.invite(u.id, { name: u.responsibleName ?? undefined, email: u.email ?? undefined, phone: u.phone ?? undefined, since: dto.since, send: dto.send && !!u.email, replaceCurrent: true }, host, actor);
        out.push({ unitId: u.id, url: r.url, email: r.email });
      } catch (e) {
        if (!(e instanceof HttpException)) throw e;
        out.push({ unitId: u.id, error: e.message });
      }
    }
    return { invites: out };
  }

  /** Link novo para um convite ainda não aceito. O anterior para de funcionar. */
  async renew(id: string, host: string, send: boolean, actor: Actor) {
    const { row, unit } = await this.find(id, actor);
    if (row.acceptedAt) throw new BadRequestException('O convite já foi aceito');
    if (row.endsAt) throw new BadRequestException('Este acesso já foi encerrado');
    const token = randomBytes(32).toString('base64url');
    await this.repo.update(id, { inviteHash: hash(token), inviteExpiresAt: new Date(Date.now() + INVITE_DAYS * 86_400_000) });
    return this.deliver(row, unit, token, host, send);
  }

  /** Mudou-se: continua vendo até o último dia e nada do que vier depois. Convite não aceito é cancelado. */
  async end(id: string, lastDay: string, actor: Actor) {
    const { row } = await this.find(id, actor);
    if (!row.acceptedAt) {
      await this.repo.delete(id);
      return { ok: true };
    }
    const now = new Date();
    const end = dayStart(lastDay, 1);
    // Saindo hoje: o acesso termina agora. Data futura fica agendada.
    const endsAt = end > now && dayStart(lastDay) <= now ? now : end;
    if (endsAt <= row.startsAt) throw new BadRequestException(`O morador está na unidade desde ${dateBr(row.startsAt)}. A saída precisa ser depois.`);
    const next = await this.repo.find({ where: { unitId: row.unitId, id: Not(id), acceptedAt: Not(IsNull()) } });
    const after = next.filter((r) => row.endsAt && r.startsAt >= row.endsAt && r.userId !== row.userId);
    if (after.some((r) => endsAt > r.startsAt)) throw new BadRequestException('Outro morador já entrou na unidade antes deste dia');
    await this.repo.update(id, { endsAt });
    if (row.userId) this.auth.forget(row.userId);
    return { ok: true };
  }

  private async find(id: string, actor: Actor) {
    const row = await this.repo.findOne({ where: { id } });
    if (!row) throw new NotFoundException('Morador não encontrado');
    return { row, unit: await this.condos.getUnit(row.unitId, actor) };
  }

  private async deliver(row: UnitResident, unit: Awaited<ReturnType<CondominiumsService['getUnit']>>, token: string, host: string, send: boolean) {
    const tenant = await this.tenants.current();
    const base = panelBase({ host, domains: tenant.domains, panelUrl: this.config.get<string>('panelUrl'), port: this.config.get<number>('port') ?? 3000 });
    // O código vai depois do #, que o navegador não envia ao servidor.
    const url = `${base}/convite${tenant.isPlatform ? '' : `?empresa=${encodeURIComponent(tenant.slug)}`}#${token}`;
    let email: string | null = null;
    if (send && row.email) {
      const place = `${unit.condominium?.name ?? ''} · Unidade ${unit.label}`;
      const intro = `${row.name ? `Olá, ${row.name}. ` : ''}Você já pode acompanhar o consumo da sua unidade pelo celular.`;
      const note = `O convite vale por ${INVITE_DAYS} dias e só pode ser usado uma vez. Se você não mora nesta unidade, ignore este e-mail.`;
      email = await this.notifications.sendCondoMail(
        'resident.invite',
        unit.condominiumId,
        { email: row.email, name: row.name },
        `Acompanhe o consumo da unidade ${unit.label} · %%BRAND_NAME%%`,
        layout('Acompanhe o seu consumo', esc(place), `<p style="font-size:15px">${esc(intro)}</p>${button('Criar o meu acesso', url)}<p style="color:#5f6368;font-size:13px">${esc(note)}</p>`),
        textVersion('Acompanhe o seu consumo', [place, '', intro, '', url, '', note]),
      );
    }
    return { id: row.id, unitId: unit.id, url, email };
  }

  // ------------------------------------------------------------ convite (sem login)
  private limit(l: RateLimit, ip: string | null) {
    if (!l.take(ip ?? 'desconhecido')) throw new HttpException('Muitas tentativas seguidas. Tente de novo em alguns minutos.', HttpStatus.TOO_MANY_REQUESTS);
  }

  private async pending(token: string) {
    const [row]: { id: string; tenant_id: string; unit_id: string; name: string | null; email: string | null; condominium_id: string }[] = await runAsSystem(() =>
      this.db.query(
        `SELECT r.id, r.tenant_id, r.unit_id, r.name, r.email, u.condominium_id
           FROM unit_residents r JOIN units u ON u.id = r.unit_id JOIN tenants t ON t.id = r.tenant_id AND t.active
          WHERE r.invite_hash = $1 AND r.accepted_at IS NULL AND r.invite_expires_at > now() AND (r.ends_at IS NULL OR r.ends_at > now())`,
        [hash(token)],
      ),
    );
    if (!row) throw new NotFoundException(INVALID);
    return row;
  }

  async check(token: string, ip: string | null) {
    this.limit(this.checks, ip);
    const r = await this.pending(token);
    return runWithTenant(r.tenant_id, async () => {
      const unit = await this.condos.getUnit(r.unit_id);
      const user = r.email ? await runAsSystem(() => this.users.findOne({ where: { email: r.email! } })) : null;
      return {
        brand: await this.branding.publicFor({ tenantId: r.tenant_id, condominiumIds: [r.condominium_id] }),
        condominiumName: unit.condominium?.name ?? '',
        unitLabel: unit.label,
        name: r.name,
        email: r.email,
        /** Já usa o sistema com este e-mail: entra com a senha que tem. */
        hasAccount: !!user && user.tenantId === r.tenant_id,
      };
    });
  }

  async accept(dto: AcceptInviteDto, ip: string | null) {
    this.limit(this.accepts, ip);
    const r = await this.pending(dto.token);
    const email = r.email ?? dto.email?.trim().toLowerCase();
    if (!email) throw new BadRequestException('Informe o seu e-mail');
    const existing = await runAsSystem(() => this.users.findOne({ where: { email } }));
    if (existing && existing.tenantId !== r.tenant_id) throw new ConflictException('Este e-mail já é usado em outro sistema de medição. Peça um convite com outro e-mail.');
    // Quem já tem conta prova que é a dona do e-mail pela senha.
    if (existing) await this.auth.login({ email, password: dto.password });
    const name = dto.name?.trim() || r.name;
    if (!existing && (!name || name.length < 2)) throw new BadRequestException('Informe o seu nome');
    if (!existing && dto.password.length < 8) throw new BadRequestException('A senha precisa ter ao menos 8 caracteres');

    const userId = await runWithTenant(r.tenant_id, () =>
      this.db.transaction(async (m) => {
        // Trava o convite: dois toques no botão não criam dois acessos.
        const [open] = await m.query(`SELECT id FROM unit_residents WHERE id = $1 AND accepted_at IS NULL FOR UPDATE`, [r.id]);
        if (!open) throw new NotFoundException(INVALID);
        const id = existing?.id ?? (await this.auth.createResident(m, { name: name!, email, password: dto.password })).id;
        await m.update(UnitResident, r.id, { userId: id, email, name: existing?.name ?? name, acceptedAt: new Date(), inviteHash: null, inviteExpiresAt: null });
        return id;
      }),
    );
    this.auth.forget(userId);
    return this.auth.login({ email, password: dto.password });
  }
}
