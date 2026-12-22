import type { AuditChange, AuditItem } from './types';
import { brl, dayLabel, EXPORT_COLUMNS, ExportColumn, modalityLabel, TariffVersion } from './billing';
import { dateTime, roleLabel, utilityLabel } from './format';

/** Tipo do registro: [singular, plural, feminino?]. */
export const AUDIT_ENTITY: Record<string, [string, string, boolean?]> = {
  condominium: ['condomínio', 'condomínios'],
  unit: ['unidade', 'unidades', true],
  resident: ['morador', 'moradores'],
  contact: ['responsável', 'responsáveis'],
  meter: ['medidor', 'medidores'],
  meter_replacement: ['troca de medidor', 'trocas de medidor', true],
  field_reading: ['leitura em campo', 'leituras em campo', true],
  reservoir: ['reservatório', 'reservatórios'],
  device: ['dispositivo', 'dispositivos'],
  alert_rule: ['regra de alerta', 'regras de alerta', true],
  alert: ['alerta', 'alertas'],
  user: ['usuário', 'usuários'],
  api_key: ['chave de API', 'chaves de API', true],
  webhook: ['webhook', 'webhooks'],
  connection: ['integração', 'integrações', true],
  metam: ['equipamento Metam', 'equipamentos Metam'],
  tenant: ['empresa', 'empresas', true],
  reading_retention: ['prazo das leituras', 'prazos das leituras'],
  mail_settings: ['configuração de e-mail', 'configurações de e-mail', true],
  billing_cycle: ['fechamento da cobrança', 'fechamentos da cobrança'],
  billing_tariff: ['tarifa', 'tarifas', true],
  billing_config: ['regra de cobrança', 'regras de cobrança', true],
  billing_unit: ['unidade na cobrança', 'unidades na cobrança', true],
  billing_template: ['modelo da filipeta', 'modelos da filipeta'],
};

const FIELD: Record<string, string> = {
  name: 'Nome',
  external_code: 'Código no seu sistema',
  document: 'CNPJ',
  address: 'Endereço',
  city: 'Cidade',
  group_name: 'Grupo',
  billing_day: 'Dia de corte',
  unit_notifications: 'Avisos para as unidades',
  digest_enabled: 'Resumo diário',
  notes: 'Observações',
  active: 'Ativo',
  enabled: 'Ligado',
  raw_days: 'Dias com todas as leituras',
  meter_utility: 'Tipo de medição',
  condominium_id: 'Condomínio',
  condominium_ids: 'Acesso',
  block: 'Bloco',
  number: 'Número',
  responsible_name: 'Responsável',
  email: 'E-mail',
  phone: 'Telefone',
  starts_at: 'Mora na unidade desde',
  ends_at: 'Acesso até',
  notify_alerts: 'Recebe alertas',
  notify_digest: 'Recebe resumo e relatórios',
  alert_topics: 'Tipos de alerta',
  role: 'Perfil',
  device_id: 'Dispositivo',
  unit_id: 'Unidade',
  code: 'Código',
  utility: 'Tipo',
  unit: 'Unidade de medida',
  consumer_unit: 'Unidade consumidora',
  multiplier: 'Multiplicador',
  replaced_at: 'Data da troca',
  old_device_id: 'Dispositivo retirado',
  new_device_id: 'Dispositivo instalado',
  old_code: 'Código retirado',
  new_code: 'Código instalado',
  old_multiplier: 'Multiplicador retirado',
  new_multiplier: 'Multiplicador instalado',
  old_final_reading: 'Leitura final do retirado',
  new_initial_reading: 'Leitura inicial do instalado',
  reason: 'Motivo',
  value: 'Leitura',
  original_value: 'Leitura enviada',
  status: 'Situação',
  review_note: 'Observação da conferência',
  'field_settings.requirePhoto': 'Exigir foto na leitura em campo',
  'field_settings.aiReading': 'Conferir foto com IA',
  'field_settings.saveLocation': 'Guardar o local da leitura em campo',
  capacity_liters: 'Capacidade (L)',
  height_cm: 'Altura (cm)',
  min_level_percent: 'Nível mínimo (%)',
  max_level_percent: 'Nível máximo (%)',
  metric: 'Métrica',
  condition: 'Condição',
  threshold: 'Limite',
  severity: 'Severidade',
  auto_resolve: 'Resolve sozinho',
  password_hash: 'Senha',
  credentials: 'Credenciais',
  webhook_secret: 'Segredo do webhook',
  secret: 'Segredo',
  key_hash: 'Chave',
  provider_code: 'Provedor',
  url: 'Endereço (URL)',
  events: 'Eventos',
  scopes: 'Permissões',
  expires_at: 'Validade',
  domains: 'Endereços do painel',
  'settings.mainMeter': 'Medidor geral',
  'settings.waterTariff': 'Tarifa de água',
  'settings.gasTariff': 'Tarifa de gás',
  'settings.energyTariff': 'Tarifa de energia',
  'settings.leakMinLitersPerHour': 'Vazamento a partir de (L/h)',
  'settings.anomalyHighPercent': 'Consumo alto a partir de (%)',
  'settings.anomalyLowPercent': 'Consumo baixo a partir de (%)',
  'settings.ignoreLeak': 'Ignorar vazamento',
  'settings.ignoreAnomaly': 'Ignorar consumo fora do padrão',
  'branding.productName': 'Nome do painel',
  'branding.logoUrl': 'Logo',
  'branding.iconUrl': 'Ícone do aplicativo',
  'branding.primaryColor': 'Cor principal',
  'branding.supportEmail': 'E-mail de suporte',
  mode: 'Forma de envio',
  smtp_host: 'Servidor de e-mail',
  smtp_port: 'Porta',
  smtp_user: 'Usuário do e-mail',
  smtp_password: 'Senha do e-mail',
  smtp_from: 'Remetente (servidor próprio)',
  domain_from: 'Remetente (domínio próprio)',
  domain_name: 'Domínio do remetente',
  provider_api_key: 'Chave do serviço de envio',
  'branding.emailFromName': 'Nome do remetente',
  'branding.showPoweredBy': 'Mostrar “powered by”',
  'branding.secondaryColor': 'Cor secundária',
  'branding.footerText': 'Rodapé dos documentos e e-mails',
  'branding.displayName': 'Nome exibido',
  'profile.legalName': 'Razão social',
  'profile.document': 'CNPJ',
  'profile.phone': 'Telefone',
  'profile.whatsapp': 'WhatsApp',
  'profile.email': 'E-mail',
  'profile.website': 'Site',
  'profile.address': 'Endereço',
  'profile.city': 'Cidade',
  'profile.state': 'Estado',
  'profile.zipCode': 'CEP',
  'limits.maxMeters': 'Limite de medidores',
  'limits.maxCondominiums': 'Limite de condomínios',
  'limits.maxUsers': 'Limite de usuários',
  'limits.aiPhotosPerMonth': 'Fotos lidas por IA por mês',
  'notify.emails': 'E-mails avisados',
  versions: 'Tabelas de preço',
  kind: 'Tipo de tarifa',
  common_area: 'Área comum',
  ideal_fraction: 'Fração ideal',
  'settings.modality': 'Modalidade de cobrança',
  'settings.averageBase': 'Conta dividida por',
  'settings.differenceMode': 'Destino da diferença',
  'settings.excessFrom': 'Mínimo fora da divisão',
  'settings.shareCredit': 'Devolver diferença a mais',
  'settings.rounding': 'Arredondamento do consumo',
  'settings.conversionFactor': 'Conversão do consumo',
  'settings.serviceFee': 'Taxa por unidade',
  'settings.serviceFeeLabel': 'Nome da taxa',
  'settings.chargedUnit': 'Unidade cobrada',
  'settings.toleranceDays': 'Tolerância da última leitura (dias)',
  'settings.averageCycles': 'Fechamentos na média',
  'settings.includeWithoutMeter': 'Incluir unidades sem medidor',
  'settings.slipTitle': 'Título da filipeta',
  'settings.slipsPerPage': 'Filipetas por folha',
  'settings.showHistory': 'Mostrar histórico',
  'settings.showBreakdown': 'Mostrar composição do valor',
  'settings.showBill': 'Mostrar conta da concessionária',
  'settings.showResponsible': 'Mostrar responsável',
  'settings.message': 'Recado da filipeta',
  'settings.emailSubject': 'Assunto do e-mail',
  'settings.emailMessage': 'Mensagem do e-mail',
  'settings.exportName': 'Nome do formato do arquivo',
  'settings.exportVolumeDigits': 'Casas decimais do consumo no arquivo',
  'settings.exportEncoding': 'Codificação do arquivo',
  'settings.exportIntro': 'Linhas antes do cabeçalho',
  'settings.exportFormat': 'Formato do arquivo',
  'settings.exportSeparator': 'Separador do arquivo',
  'settings.exportHeader': 'Cabeçalho no arquivo',
  'settings.exportDecimal': 'Valores no arquivo',
  'settings.exportColumns': 'Colunas do arquivo',
  'settings.exportDescription': 'Descrição no arquivo',
};

const READING_STATUS: Record<string, string> = { review: 'para conferir', accepted: 'aceita', rejected: 'descartada' };

const BILLING_VALUE: Record<string, Record<string, string>> = {
  'settings.modality': modalityLabel,
  'settings.averageBase': { conta: 'consumo da conta', unidades: 'soma das unidades' },
  'settings.differenceMode': { condominio: 'fica com o condomínio', igual: 'partes iguais', consumo: 'pelo consumo', excedente: 'por quem passou do mínimo', fracao: 'fração ideal' },
  'settings.exportFormat': { csv: 'CSV', txt: 'TXT com separador', fixo: 'TXT de posição fixa', xlsx: 'Excel' },
  kind: { concessionaria: 'concessionária', propria: 'tarifa própria' },
};

export const auditField = (f: string) => FIELD[f] ?? f;

export function auditValue(field: string, v: unknown): string {
  if (v === null || v === undefined || v === '') return 'vazio';
  if (typeof v === 'boolean') return v ? 'sim' : 'não';
  if (typeof v === 'number') return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 6 }).format(v);
  if (field === 'versions' && Array.isArray(v)) return (v as TariffVersion[]).map((x) => `desde ${dayLabel(x.validFrom)}: ${x.definition.tiers.map((t) => brl(t.price)).join(', ')}`).join('; ');
  if (field === 'settings.exportColumns' && Array.isArray(v)) return (v as { key: ExportColumn; title?: string }[]).map((x) => (x.title ? `${x.title} = ` : '') + (EXPORT_COLUMNS[x.key] ?? x.key)).join(', ');
  if (Array.isArray(v)) return v.map((x) => (typeof x === 'object' ? JSON.stringify(x) : String(x))).join(', ');
  if (typeof v === 'object') return JSON.stringify(v);
  const s = String(v);
  if (BILLING_VALUE[field]?.[s]) return BILLING_VALUE[field][s];
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:/.test(s)) return dateTime(s);
  if (field === 'role') return (roleLabel as Record<string, string>)[s] ?? s;
  if (field === 'status') return READING_STATUS[s] ?? s;
  if (field === 'utility' || field === 'meter_utility') return (utilityLabel as Record<string, string>)[s] ?? s;
  return s;
}

const VERB: Record<string, [string, string]> = { create: ['Criou', 'Criou'], update: ['Alterou', 'Alterou'], delete: ['Excluiu', 'Excluiu'] };

/** Frase da linha: "Alterou o condomínio", "Criou 12 unidades" ou a ação registrada. */
export function auditTitle(i: Pick<AuditItem, 'action' | 'entity' | 'label' | 'count'>): string {
  if (i.label) return i.label;
  const [one, many, fem] = AUDIT_ENTITY[i.entity] ?? [i.entity, i.entity];
  const verb = VERB[i.action]?.[0] ?? i.action;
  return i.count > 1 ? `${verb} ${i.count} ${many}` : `${verb} ${fem ? 'a' : 'o'} ${one}`;
}

/** Ao criar ou excluir interessa o valor em si; ao alterar, o antes e o depois. */
export function auditChangeText(action: string, c: AuditChange): string {
  if (c.secret) return action === 'delete' ? 'removida' : action === 'create' ? 'definida' : 'alterada';
  if (action === 'create') return auditValue(c.field, c.to);
  if (action === 'delete') return auditValue(c.field, c.from);
  return `${auditValue(c.field, c.from)} → ${auditValue(c.field, c.to)}`;
}
