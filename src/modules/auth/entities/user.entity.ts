import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { AccessScope } from '../access.js';
import { UserRole } from '../roles.js';

/** Usuário do painel web. */
@Entity('users')
export class User {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 200, unique: true })
  email: string;

  @Column({ length: 150 })
  name: string;

  @Column({ name: 'password_hash', length: 200, select: false })
  passwordHash: string;

  @Column({ type: 'varchar', length: 20, default: UserRole.VIEWER })
  role: UserRole;

  @Column({ default: true })
  active: boolean;

  /** Empresa dona do registro. Preenchida pelo banco a partir da empresa da operação. */
  @Column({ name: 'tenant_id', type: 'uuid', insert: false, update: false })
  tenantId: string;

  /** Onde o usuário atua: empresa inteira ou só os condomínios/unidades de user_access. */
  @Column({ name: 'access_scope', type: 'varchar', length: 20, default: AccessScope.COMPANY })
  accessScope: AccessScope;

  /** Sessões abertas antes deste momento não valem mais (senha redefinida). */
  @Column({ name: 'sessions_valid_from', type: 'timestamptz', nullable: true, select: false })
  sessionsValidFrom: Date | null;

  @Column({ name: 'last_login_at', type: 'timestamptz', nullable: true })
  lastLoginAt: Date | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
