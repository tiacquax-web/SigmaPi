import { Column, Entity, Index, PrimaryGeneratedColumn } from 'typeorm';

/** Condomínio (ou unidade, para o morador) liberado para um usuário de acesso restrito. */
@Entity('user_access')
@Index(['userId'])
export class UserAccess {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'tenant_id', type: 'uuid', insert: false, update: false })
  tenantId: string;

  @Column({ name: 'user_id', type: 'uuid' })
  userId: string;

  @Column({ name: 'condominium_id', type: 'uuid' })
  condominiumId: string;

  /** Vazio = o condomínio inteiro. */
  @Column({ name: 'unit_id', type: 'uuid', nullable: true })
  unitId: string | null;
}
