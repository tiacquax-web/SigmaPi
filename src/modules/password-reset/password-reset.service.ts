import { BadRequestException, HttpException, HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes, randomUUID } from 'crypto';
import { DataSource, Repository } from 'typeorm';
import { runAsSystem, runWithTenant } from '../../common/tenancy/tenant-context.js';
import { AuthService } from '../auth/auth.service.js';
import { User } from '../auth/entities/user.entity.js';
import { MailSettingsService } from '../mail/mail-settings.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { button, esc, fmtDate, layout, textVersion } from '../notifications/templates.js';
import { Tenant } from '../tenants/tenant.entity.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { panelBase, RateLimit, resetUrl } from './reset-link.js';

/** Link pedido na tela de login vale 1 hora; o gerado pelo administrador, 24 horas. */
const SELF_MINUTES = 60;
const ADMIN_MINUTES = 24 * 60;
const MAX_PER_USER_HOUR = 5;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Recuperação de senha: link de uso único por e-mail, com a marca da empresa do usuário.
 * A resposta ao pedido é sempre a mesma, para não revelar quais e-mails têm cadastro.
 */
@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);
  private readonly requests = new RateLimit(10, 10 * 60_000);
  private readonly attempts = new RateLimit(20, 10 * 60_000);

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectDataSource() private readonly db: DataSource,
    private readonly auth: AuthService,
    private readonly tenants: TenantsService,
    private readonly notifications: NotificationsService,
    private readonly mail: MailSettingsService,
    private readonly config: ConfigService,
  ) {}

  private limit(l: RateLimit, ip: string | null) {
    if (!l.take(ip ?? 'desconhecido')) throw new HttpException('Muitas tentativas seguidas. Tente de novo em alguns minutos.', HttpStatus.TOO_MANY_REQUESTS);
  }

  async request(email: string, host: string, ip: string | null) {
    this.limit(this.requests, ip);
    // Em segundo plano: o tempo de resposta também não revela se o e-mail existe.
    void this.sendFor(email.trim().toLowerCase(), host).catch((e) => this.logger.error(`Recuperação de senha falhou: ${e instanceof Error ? e.message : e}`));
    return { ok: true, emailConfigured: await this.mail.anyReady() };
  }

  private async sendFor(email: string, host: string) {
    const user = await runAsSystem(() => this.users.findOne({ where: { email } }));
    if (!user?.active) return;
    const tenant = await this.tenants.get(user.tenantId);
    if (!tenant.active) return;
    const [{ n }] = await runAsSystem(() => this.db.query(`SELECT count(*)::int AS n FROM password_resets WHERE user_id = $1 AND created_at > now() - interval '1 hour'`, [user.id]));
    if (n >= MAX_PER_USER_HOUR) return;
    const { url } = await this.createLink(user, tenant, host, SELF_MINUTES);
    await runWithTenant(tenant.id, () => this.mailLink(user, url, 'Recebemos um pedido para redefinir a sua senha.', 'O link vale por 1 hora e só pode ser usado uma vez. Se não foi você, ignore este e-mail: a sua senha continua a mesma.'));
  }

  /** Link gerado pelo administrador, para enviar pelo e-mail do sistema ou copiar. */
  async adminLink(userId: string, host: string, send: boolean) {
    const user = await this.users.findOne({ where: { id: userId } });
    if (!user) throw new NotFoundException('Usuário não encontrado');
    if (!user.active) throw new BadRequestException('Ative o usuário antes de gerar o link');
    const tenant = await this.tenants.get(user.tenantId);
    const link = await this.createLink(user, tenant, host, ADMIN_MINUTES);
    const email = send ? await this.mailLink(user, link.url, 'O administrador gerou um link para você criar a sua senha.', 'O link vale por 24 horas e só pode ser usado uma vez.') : null;
    return { ...link, email };
  }

  private async createLink(user: User, tenant: Tenant, host: string, minutes: number) {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = new Date(Date.now() + minutes * 60_000);
    await runWithTenant(tenant.id, async () => {
      await this.db.query(`DELETE FROM password_resets WHERE created_at < now() - interval '7 days'`);
      await this.db.query(`INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, $3)`, [user.id, hash(token), expiresAt]);
    });
    const base = panelBase({ host, domains: tenant.domains, panelUrl: this.config.get<string>('panelUrl'), port: this.config.get<number>('port') ?? 3000 });
    return { url: resetUrl(base, tenant.isPlatform ? null : tenant.slug, token), expiresAt };
  }

  private mailLink(user: User, url: string, intro: string, note: string) {
    return this.notifications.sendAccountMail(
      'account.password_reset',
      { email: user.email, name: user.name },
      'Criar nova senha · %%BRAND_NAME%%',
      layout('Criar nova senha', `Olá, ${esc(user.name)}. ${esc(intro)}`, `${button('Criar nova senha', url)}<p style="color:#5f6368;font-size:13px">${esc(note)}</p>`),
      textVersion('Criar nova senha', [`Olá, ${user.name}. ${intro}`, '', url, '', note]),
    );
  }

  async check(token: string, ip: string | null) {
    this.limit(this.attempts, ip);
    const rows = await runAsSystem(() => this.db.query(`SELECT 1 FROM password_resets r JOIN users u ON u.id = r.user_id WHERE r.token_hash = $1 AND r.used_at IS NULL AND r.expires_at > now() AND u.active`, [hash(token)]));
    return { valid: rows.length > 0 };
  }

  async reset(token: string, password: string, ip: string | null) {
    this.limit(this.attempts, ip);
    const invalid = () => new BadRequestException('Este link não vale mais. Peça um novo na tela de entrada.');
    const pending: { user_id: string }[] = await runAsSystem(() => this.db.query(`SELECT user_id FROM password_resets WHERE token_hash = $1`, [hash(token)]));
    const user = pending[0] ? await runAsSystem(() => this.users.findOne({ where: { id: pending[0].user_id } })) : null;
    if (!user?.active || !(await this.tenants.get(user.tenantId)).active) throw invalid();
    // Marca como usado numa operação só: dois envios ao mesmo tempo não trocam a senha duas vezes.
    const [used] = await runAsSystem(() => this.db.query(`UPDATE password_resets SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING id`, [hash(token)]));
    if (!used.length) throw invalid();
    await this.auth.setPassword(user.id, password, { id: user.id, name: user.name, email: user.email, ip, requestId: randomUUID() });
    await runAsSystem(() => this.db.query(`UPDATE password_resets SET used_at = now() WHERE user_id = $1 AND used_at IS NULL`, [user.id]));
    void runWithTenant(user.tenantId, () =>
      this.notifications.sendAccountMail(
        'account.password_changed',
        { email: user.email, name: user.name },
        'Sua senha foi alterada · %%BRAND_NAME%%',
        layout('Sua senha foi alterada', `Olá, ${esc(user.name)}.`, `<p style="font-size:14px">A senha do seu acesso foi alterada em ${esc(fmtDate(new Date()))}. Se não foi você, avise o administrador do sistema.</p>`),
        textVersion('Sua senha foi alterada', [`A senha do seu acesso foi alterada em ${fmtDate(new Date())}. Se não foi você, avise o administrador do sistema.`]),
      ),
    ).catch((e) => this.logger.error(`Aviso de senha alterada falhou: ${e}`));
    return { ok: true, email: user.email };
  }
}
