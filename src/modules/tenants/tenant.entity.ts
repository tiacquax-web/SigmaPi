import type { OrgProfile } from '../branding/brand.js';
import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';

/** Marca da empresa no painel, nos e-mails e nos relatórios. */
export interface TenantBranding {
  /** Nome exibido no painel e nos e-mails (padrão: nome da empresa). */
  productName?: string;
  /** Logo (URL https ou imagem em data URL). */
  logoUrl?: string;
  /** Ícone quadrado do aplicativo instalado no celular (padrão: a logo). */
  iconUrl?: string;
  /** Cor principal (#RRGGBB). */
  primaryColor?: string;
  /** Cor de apoio em documentos (#RRGGBB). Padrão: a principal. */
  secondaryColor?: string;
  /** Texto do rodapé dos documentos e e-mails (ex.: horário de atendimento). */
  footerText?: string;
  /** Nome do remetente dos e-mails. */
  emailFromName?: string;
  /** Endereço do remetente (precisa ser aceito pelo servidor SMTP). */
  emailFrom?: string;
  /** Contato de suporte mostrado no painel e nos e-mails. */
  supportEmail?: string;
  /** Mostrar "powered by SigmaPi" no painel e nos e-mails. Padrão: não (só a marca da empresa). */
  showPoweredBy?: boolean;
}

export interface TenantLimits {
  maxMeters?: number | null;
  maxCondominiums?: number | null;
  maxUsers?: number | null;
  /** Fotos que a IA pode ler por mês. Vazio ou zero: não liberado (cada foto tem custo para a plataforma). */
  aiPhotosPerMonth?: number | null;
}

/** Empresa cliente do SigmaPi. A empresa da plataforma (is_platform) administra as demais. */
@Entity('tenants')
export class Tenant {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ length: 60, unique: true })
  slug: string;

  @Column({ length: 150 })
  name: string;

  @Column({ name: 'is_platform', default: false })
  isPlatform: boolean;

  @Column({ default: true })
  active: boolean;

  @Column({ type: 'jsonb', default: () => "'{}'" })
  branding: TenantBranding;

  /** Dados cadastrais e contatos da empresa, usados em documentos e e-mails. */
  @Column({ type: 'jsonb', default: () => "'{}'" })
  profile: OrgProfile;

  /** Endereços próprios do painel (ex.: painel.empresa.com.br). */
  @Column({ type: 'text', array: true, default: () => "'{}'" })
  domains: string[];

  @Column({ type: 'jsonb', default: () => "'{}'" })
  limits: TenantLimits;

  @Column({ type: 'text', nullable: true })
  notes: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at', type: 'timestamptz' })
  updatedAt: Date;
}
