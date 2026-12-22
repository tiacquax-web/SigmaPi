import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import nodemailer from 'nodemailer';
import type SMTPTransport from 'nodemailer/lib/smtp-transport/index.js';
import { Repository } from 'typeorm';
import { runAsSystem } from '../../common/tenancy/tenant-context.js';
import { SecretBox } from '../../common/utils/secret-box.js';
import type { Tenant } from '../tenants/tenant.entity.js';
import { TenantsService } from '../tenants/tenants.service.js';
import type { SmtpDto, UpdateMailDto } from './dto/mail.dto.js';
import { domainOf, domainsOverlap, isWebmail, parseAddress } from './mail-domain.js';
import { explainMailError } from './mail-errors.js';
import { implicitTls, resolvePublicHost } from './mail-host.js';
import { MailMode, MailSettings } from './mail-settings.entity.js';
import { DnsRecord, ProviderDomain, ResendClient, ResendError } from './resend-client.js';

type TransportOptions = SMTPTransport.Options | string;

/** Conexão e remetente prontos para um envio. */
export interface MailRoute {
  mode: MailMode;
  /** Empresa dona da configuração usada (a da plataforma, no modo platform). */
  ownerId: string;
  transport: TransportOptions;
  port?: number;
  address: string;
  /** Nome do remetente quando quem envia não informa um. */
  defaultName?: string;
}

const TIMEOUTS = { connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 30_000 };

@Injectable()
export class MailSettingsService {
  private readonly logger = new Logger(MailSettingsService.name);
  private readonly box: SecretBox | null;

  constructor(
    @InjectRepository(MailSettings) private readonly repo: Repository<MailSettings>,
    private readonly tenants: TenantsService,
    private readonly config: ConfigService,
  ) {
    const material = config.get<string>('mail.secretKey');
    this.box = material ? new SecretBox(material) : null;
  }

  // ------------------------------------------------------------ envio
  /** Por onde sai o e-mail da empresa da operação atual. null = o e-mail do SigmaPi ainda não foi configurado. */
  async route(): Promise<MailRoute | null> {
    const tenant = await this.tenants.current();
    try {
      return await this.routeOf(tenant);
    } catch (e) {
      // Senha ilegível, servidor inexistente: também aparece na tela da empresa.
      await this.reportResult(tenant.id, e instanceof Error ? e.message : String(e));
      throw e;
    }
  }

  /** Alguma empresa consegue enviar? Para telas sem login, onde ainda não se sabe a empresa. */
  async anyReady(): Promise<boolean> {
    if (await this.platformReady()) return true;
    return runAsSystem(() => this.repo.exists({ where: { mode: 'smtp' } }));
  }

  async ready(): Promise<boolean> {
    const s = await this.row((await this.tenants.current()).id);
    return s?.mode === 'smtp' || (await this.platformReady());
  }

  private async routeOf(tenant: Tenant): Promise<MailRoute | null> {
    const s = await this.row(tenant.id);
    if (s?.mode === 'smtp') return this.smtpRoute(s);
    if (s?.mode === 'domain') {
      return { mode: 'domain', ownerId: tenant.id, address: s.domainFrom!, ...this.providerTransport(await this.providerKey()) };
    }
    if (!tenant.isPlatform) {
      const route = await this.routeOf(await this.tenants.platformTenant());
      return route && { ...route, mode: 'platform' };
    }
    const url = this.config.get<string>('alerts.smtpUrl');
    if (!url) return null;
    const from = parseAddress(this.config.get<string>('alerts.emailFrom')!);
    return { mode: 'platform', ownerId: tenant.id, transport: url, address: from.address, defaultName: from.name };
  }

  private async smtpRoute(s: MailSettings): Promise<MailRoute> {
    const transport = await this.smtpTransport({ host: s.smtpHost!, port: s.smtpPort!, user: s.smtpUser! }, this.unseal(s.smtpPassword!, s.tenantId));
    return { mode: 'smtp', ownerId: s.tenantId, transport, port: s.smtpPort!, address: s.smtpFrom! };
  }

  private async smtpTransport(smtp: { host: string; port: number; user: string }, pass: string): Promise<SMTPTransport.Options> {
    const secure = implicitTls(smtp.port);
    return {
      // Conecta no IP já conferido; o certificado continua sendo o do nome informado.
      host: await this.resolveHost(smtp.host),
      port: smtp.port,
      secure,
      requireTLS: !secure,
      tls: { servername: smtp.host, minVersion: 'TLSv1.2' },
      auth: { user: smtp.user, pass },
      ...TIMEOUTS,
    };
  }

  /** Separado para os testes. */
  protected resolveHost(host: string) {
    return resolvePublicHost(host);
  }

  private providerTransport(apiKey: string): { transport: TransportOptions; port: number } {
    const { host, port } = this.config.get<{ host: string; port: number }>('mail.providerSmtp')!;
    const secure = implicitTls(port);
    return { transport: { host, port, secure, requireTLS: !secure, auth: { user: 'resend', pass: apiKey }, ...TIMEOUTS }, port };
  }

  /** Guarda (ou limpa) a falha da configuração, para aparecer na tela. */
  async reportResult(ownerId: string, error: string | null) {
    await runAsSystem(() =>
      this.repo
        .createQueryBuilder()
        .update()
        // updated_at é da configuração, não dos envios.
        .set({ lastError: error, lastErrorAt: error ? new Date() : null, updatedAt: () => 'updated_at' })
        .where('tenant_id = :id', { id: ownerId })
        .andWhere(error ? 'true' : 'last_error IS NOT NULL')
        .execute(),
    ).catch((e) => this.logger.warn(`Resultado do envio não registrado: ${e}`));
  }

  // ------------------------------------------------------------ tela
  async view() {
    const tenant = await this.tenants.current();
    const s = await this.row(tenant.id);
    const platform = await this.tenants.platformTenant();
    const p = tenant.isPlatform ? s : await this.row(platform.id);
    const envReady = !!this.config.get<string>('alerts.smtpUrl');
    const platformAddress =
      p?.mode === 'smtp' ? p.smtpFrom : p?.mode === 'domain' ? p.domainFrom : envReady ? parseAddress(this.config.get<string>('alerts.emailFrom')!).address : null;
    return {
      isPlatform: tenant.isPlatform,
      mode: s?.mode ?? 'platform',
      /** O e-mail do SigmaPi, usado por quem não escolheu o próprio. */
      platform: { ready: !!platformAddress, address: platformAddress },
      /** O serviço de envio está ligado: dá para usar o próprio domínio sem senha. */
      domainAvailable: !!p?.providerApiKey,
      smtp: s?.smtpHost ? { host: s.smtpHost, port: s.smtpPort, user: s.smtpUser, from: s.smtpFrom, hasPassword: !!s.smtpPassword } : null,
      domain: s?.domainName ? { from: s.domainFrom, name: s.domainName, status: s.domainStatus, verified: s.domainStatus === 'verified', records: s.domainRecords } : null,
      lastError: s?.lastError ?? null,
      lastErrorAt: s?.lastErrorAt ?? null,
    };
  }

  /** Muda o modo. O servidor próprio só é aceito depois de conectar e entrar com a senha. */
  async update(dto: UpdateMailDto) {
    const tenant = await this.tenants.current();
    const s = await this.row(tenant.id);
    if (dto.mode === 'domain' && s?.domainStatus !== 'verified') throw new BadRequestException('Confirme o domínio antes de usar este endereço');
    const patch: Partial<MailSettings> = dto.mode === 'smtp' ? await this.checkedSmtp(tenant.id, dto.smtp, s) : {};
    await this.save(tenant.id, { ...patch, mode: dto.mode, lastError: null, lastErrorAt: null });
    return this.view();
  }

  private async checkedSmtp(tenantId: string, smtp: SmtpDto | undefined, saved: MailSettings | null): Promise<Partial<MailSettings>> {
    if (!smtp) throw new BadRequestException('Informe os dados do servidor de e-mail');
    // A senha salva só vale para o mesmo servidor e usuário: não é enviada para outro endereço.
    const same = saved?.smtpPassword && saved.smtpHost === smtp.host && saved.smtpUser === smtp.user;
    if (!smtp.password && !same) throw new BadRequestException('Informe a senha');
    const password = smtp.password || this.unseal(saved!.smtpPassword!, tenantId);
    try {
      const transport = nodemailer.createTransport(await this.smtpTransport(smtp, password));
      await transport.verify();
    } catch (e) {
      throw new BadRequestException(explainMailError(e, smtp.port));
    }
    return { smtpHost: smtp.host, smtpPort: smtp.port, smtpUser: smtp.user, smtpFrom: smtp.from, smtpPassword: this.seal(password, tenantId) };
  }

  // ------------------------------------------------------------ domínio próprio
  /** Cadastra o domínio do remetente e devolve os registros a criar no DNS. */
  async setDomain(from: string) {
    const tenant = await this.tenants.current();
    const s = await this.row(tenant.id);
    const address = from.trim().toLowerCase();
    const name = domainOf(address);
    if (s?.domainName === name) {
      await this.save(tenant.id, { domainFrom: address });
      return this.view();
    }
    if (isWebmail(name)) throw new BadRequestException(`Use um endereço do domínio da sua empresa: ${name} é de um provedor aberto e não pode ser autorizado`);
    if (s?.mode === 'domain') throw new BadRequestException('Este domínio está em uso. Escolha outra forma de envio antes de trocar o domínio');
    await this.assertDomainFree(name, tenant);
    const client = await this.client();
    const domain = await this.provider(async () => {
      const mine = (await client.listDomains()).find((d) => d.name === name);
      // Já cadastrado por fora do painel (talvez confirmado): só a plataforma pode assumir.
      if (mine && !tenant.isPlatform) throw new ConflictException(`O domínio ${name} não está disponível. Fale com o suporte.`);
      return mine ? client.getDomain(mine.id) : client.createDomain(name);
    });
    // Libera a vaga do domínio anterior, que não chegou a ser usado.
    if (s?.domainId) await client.deleteDomain(s.domainId).catch((e) => this.logger.warn(`Domínio ${s.domainName} não removido do serviço de envio: ${e}`));
    await this.save(tenant.id, { domainFrom: address, domainName: name, ...this.domainFields(domain) });
    return this.view();
  }

  /** Procura os registros no DNS. A confirmação pode levar de minutos a horas. */
  async checkDomain() {
    const tenant = await this.tenants.current();
    const s = await this.row(tenant.id);
    if (!s?.domainName) throw new BadRequestException('Informe primeiro o endereço do remetente');
    const client = await this.client();
    const domain = await this.provider(async () => {
      try {
        const current = await client.getDomain(s.domainId!);
        if (current.status === 'verified') return current;
        await client.verifyDomain(current.id);
        return await client.getDomain(current.id);
      } catch (e) {
        // A conta do serviço de envio foi trocada: cadastra de novo (os registros do DNS mudam).
        if (e instanceof ResendError && e.status === 404) return client.createDomain(s.domainName!);
        throw e;
      }
    });
    await this.save(tenant.id, this.domainFields(domain));
    return this.view();
  }

  async removeDomain() {
    const tenant = await this.tenants.current();
    const s = await this.row(tenant.id);
    if (!s?.domainName) return this.view();
    if (s.mode === 'domain') throw new BadRequestException('Este domínio está em uso. Escolha outra forma de envio antes de remover');
    const client = await this.client();
    await this.provider(() => client.deleteDomain(s.domainId!).catch((e) => {
      if (!(e instanceof ResendError && e.status === 404)) throw e;
    }));
    await this.save(tenant.id, { domainFrom: null, domainName: null, domainId: null, domainStatus: null, domainRecords: [] });
    return this.view();
  }

  private domainFields(d: ProviderDomain): Partial<MailSettings> {
    const records: DnsRecord[] = (d.records ?? [])
      .filter((r) => r.record !== 'Tracking')
      .map(({ type, name, value, priority, status }) => ({ type, name, value, priority, status }));
    return { domainId: d.id, domainStatus: d.status, domainRecords: records };
  }

  /** Ninguém usa o domínio de outra empresa, nem o do SigmaPi, nem subdomínios deles. */
  private async assertDomainFree(name: string, tenant: Tenant) {
    const rows = await runAsSystem(() => this.repo.find());
    const taken = rows.filter((r) => r.tenantId !== tenant.id && r.domainName).map((r) => r.domainName!);
    if (!tenant.isPlatform) taken.push(domainOf(parseAddress(this.config.get<string>('alerts.emailFrom')!).address));
    if (taken.some((d) => domainsOverlap(d, name))) throw new ConflictException(`O domínio ${name} não está disponível. Fale com o suporte.`);
  }

  // ------------------------------------------------------------ serviço de envio (plataforma)
  async setProviderKey(apiKey: string) {
    const tenant = await this.tenants.current();
    if (!tenant.isPlatform) throw new ForbiddenException('Só a administração da plataforma configura o serviço de envio');
    await this.provider(() => this.clientFor(apiKey).listDomains());
    await this.save(tenant.id, { providerApiKey: this.seal(apiKey, tenant.id) });
    return this.view();
  }

  private clientFor(apiKey: string) {
    return new ResendClient(this.config.get<string>('mail.providerApi')!, apiKey);
  }
  private async client() {
    return this.clientFor(await this.providerKey());
  }

  private async providerKey(): Promise<string> {
    const p = await this.tenants.platformTenant();
    const s = await this.row(p.id);
    if (!s?.providerApiKey) throw new BadRequestException('O envio pelo próprio domínio ainda não está disponível. Fale com o suporte.');
    return this.unseal(s.providerApiKey, p.id);
  }

  private async provider<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      if (!(e instanceof ResendError)) throw e;
      this.logger.warn(`Serviço de envio: ${e.status} ${e.kind}: ${e.message}`);
      if (e.kind === 'restricted_api_key') throw new BadRequestException('Esta chave só permite enviar. Crie uma com permissão "Full access".');
      if (e.status === 401 || /api key is invalid/i.test(e.message)) throw new BadRequestException('A chave do serviço de envio não é válida.');
      if (e.status === 0 || e.status >= 500 || e.status === 429) throw new BadRequestException('O serviço de envio não respondeu. Tente de novo em alguns minutos.');
      throw new BadRequestException(`O serviço de envio recusou o pedido: ${e.message}`);
    }
  }

  // ------------------------------------------------------------ dados
  private async platformReady(): Promise<boolean> {
    const s = await this.row((await this.tenants.platformTenant()).id);
    return (!!s && s.mode !== 'platform') || !!this.config.get<string>('alerts.smtpUrl');
  }

  /** Como sistema: a empresa também depende da configuração da plataforma. O id vem sempre do contexto. */
  private row(tenantId: string) {
    return runAsSystem(() => this.repo.findOne({ where: { tenantId } }));
  }

  private async save(tenantId: string, patch: Partial<MailSettings>) {
    await this.repo.save({ tenantId, ...patch });
  }

  private seal(value: string, tenantId: string) {
    if (!this.box) throw new BadRequestException('Defina JWT_SECRET ou SECRETS_KEY no servidor para guardar senhas');
    return this.box.seal(value, tenantId);
  }

  private unseal(value: string, tenantId: string) {
    try {
      return this.box!.open(value, tenantId);
    } catch {
      throw new BadRequestException('A senha guardada não pode mais ser lida (a chave do servidor mudou). Informe-a de novo.');
    }
  }
}
