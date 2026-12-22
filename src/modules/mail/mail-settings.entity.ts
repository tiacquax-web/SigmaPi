import { Column, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import type { DnsRecord } from './resend-client.js';

/**
 * platform: e-mail do SigmaPi (na empresa da plataforma, a configuração do servidor, SMTP_URL);
 * domain: endereço no domínio da empresa, autorizado por DNS, sem senha;
 * smtp: servidor de e-mail da própria empresa, com usuário e senha.
 */
export type MailMode = 'platform' | 'domain' | 'smtp';

/** Por onde saem os e-mails de cada empresa. Sem registro = platform. */
@Entity('tenant_mail_settings')
export class MailSettings {
  @PrimaryColumn({ name: 'tenant_id', type: 'uuid' })
  tenantId: string;

  @Column({ type: 'varchar', length: 20, default: 'platform' })
  mode: MailMode;

  @Column({ name: 'smtp_host', type: 'varchar', length: 253, nullable: true })
  smtpHost: string | null;

  @Column({ name: 'smtp_port', type: 'int', nullable: true })
  smtpPort: number | null;

  @Column({ name: 'smtp_user', type: 'varchar', length: 254, nullable: true })
  smtpUser: string | null;

  /** Cifrada (SecretBox). Nunca sai pela API. */
  @Column({ name: 'smtp_password', type: 'text', nullable: true })
  smtpPassword: string | null;

  @Column({ name: 'smtp_from', type: 'varchar', length: 254, nullable: true })
  smtpFrom: string | null;

  @Column({ name: 'domain_from', type: 'varchar', length: 254, nullable: true })
  domainFrom: string | null;

  @Column({ name: 'domain_name', type: 'varchar', length: 253, nullable: true })
  domainName: string | null;

  /** Id do domínio no serviço de envio. */
  @Column({ name: 'domain_id', type: 'varchar', length: 100, nullable: true })
  domainId: string | null;

  @Column({ name: 'domain_status', type: 'varchar', length: 40, nullable: true })
  domainStatus: string | null;

  @Column({ name: 'domain_records', type: 'jsonb', default: () => "'[]'" })
  domainRecords: DnsRecord[];

  /** Só na empresa da plataforma: chave do serviço de envio, cifrada. */
  @Column({ name: 'provider_api_key', type: 'text', nullable: true })
  providerApiKey: string | null;

  /** Último envio que falhou por causa da configuração; limpo no envio seguinte que dá certo. */
  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  @Column({ name: 'last_error_at', type: 'timestamptz', nullable: true })
  lastErrorAt: Date | null;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
