import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/**
 * Uma conexão com um provedor (GroupLink, TIM, Metam...). Um mesmo provedor pode
 * ter várias conexões (ex.: contas/condomínios diferentes na GroupLink).
 */
@Entity('provider_connections')
export class ProviderConnection {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Empresa dona do registro. Preenchida pelo banco a partir da empresa da operação. */
  @Column({ name: 'tenant_id', type: 'uuid', insert: false, update: false })
  tenantId: string;

  /** Código do adaptador: grouplink | tim | metam ... */
  @Column({ name: 'provider_code', length: 50 })
  providerCode: string;

  @Column({ length: 150 })
  name: string;

  @Column({ default: true })
  enabled: boolean;

  /** Credenciais da conta (token, usuário, senha). Nunca devolvidas pela API. */
  @Column({ type: 'jsonb', default: () => "'{}'", select: false })
  credentials: Record<string, string>;

  /** Configurações específicas do provedor (baseUrl, mapeamento de campos...). */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  settings: Record<string, unknown>;

  /** Segredo usado para validar webhooks recebidos deste provedor. */
  @Column({ name: 'webhook_secret', type: 'varchar', length: 200, nullable: true, select: false })
  webhookSecret: string | null;

  @Column({ name: 'last_sync_at', type: 'timestamptz', nullable: true })
  lastSyncAt: Date | null;

  /** Cursor de sincronização incremental (última leitura recebida). */
  @Column({ name: 'sync_cursor', type: 'timestamptz', nullable: true })
  syncCursor: Date | null;

  @Column({ name: 'last_error', type: 'text', nullable: true })
  lastError: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
