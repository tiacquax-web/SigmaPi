import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Chave de acesso à API pública usada pelos sistemas externos. Guardamos só o hash. */
@Entity('api_keys')
export class ApiKey {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  /** Empresa dona do registro. Preenchida pelo banco a partir da empresa da operação. */
  @Column({ name: 'tenant_id', type: 'uuid', insert: false, update: false })
  tenantId: string;

  @Column({ length: 150 })
  name: string;

  /** Primeiros caracteres da chave, para identificação visual. */
  @Column({ length: 20 })
  prefix: string;

  @Column({ name: 'key_hash', length: 64, unique: true, select: false })
  keyHash: string;

  @Column({ type: 'text', array: true, default: () => "'{}'" })
  scopes: string[];

  @Column({ default: true })
  enabled: boolean;

  @Column({ name: 'expires_at', type: 'timestamptz', nullable: true })
  expiresAt: Date | null;

  @Column({ name: 'last_used_at', type: 'timestamptz', nullable: true })
  lastUsedAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}
