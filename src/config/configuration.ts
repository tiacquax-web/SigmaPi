export interface ProviderEnvConfig {
  baseUrl?: string;
  apiToken?: string;
  webhookSecret?: string;
}

export default () => ({
  env: process.env.NODE_ENV ?? 'development',
  port: parseInt(process.env.PORT ?? '3000', 10),
  adminApiKey: process.env.ADMIN_API_KEY ?? '',
  auth: {
    /** Segredo dos tokens de sessão do painel. Sem ele, deriva da ADMIN_API_KEY. */
    jwtSecret: process.env.JWT_SECRET,
    tokenTtlHours: parseFloat(process.env.SESSION_TTL_HOURS ?? '12'),
    /** Primeiro administrador, criado na inicialização se não houver usuários. */
    bootstrapEmail: process.env.ADMIN_EMAIL,
    bootstrapPassword: process.env.ADMIN_PASSWORD,
  },
  /** Endereço público do painel, usado nos links dos e-mails. */
  panelUrl: process.env.PANEL_URL || process.env.SIGMAPI_PANEL_URL || (process.env.SIGMAPI_DOMAIN ? `https://${process.env.SIGMAPI_DOMAIN.split(',')[0].trim()}` : ''),
  /** Pasta com o build do painel web (servido na raiz). */
  webDist: process.env.WEB_DIST,
  db: {
    host: process.env.DB_HOST ?? 'localhost',
    port: parseInt(process.env.DB_PORT ?? '5432', 10),
    user: process.env.DB_USER ?? 'sigmapi',
    password: process.env.DB_PASSWORD ?? 'sigmapi',
    name: process.env.DB_NAME ?? 'sigmapi',
    synchronize: process.env.DB_SYNCHRONIZE === 'true',
    runMigrations: process.env.DB_RUN_MIGRATIONS !== 'false',
  },
  acquax: {
    reservoirCron: process.env.ACQUAX_RESERVOIR_CRON ?? '*/5 * * * *',
    /** Medidores: 7h e 19h no fuso APP_TIMEZONE. */
    meterCron: process.env.ACQUAX_METER_CRON ?? '0 7,19 * * *',
  },
  sync: {
    cron: process.env.PROVIDER_SYNC_CRON ?? '*/1 * * * *',
    batchCron: process.env.BATCH_SYNC_CRON ?? '*/5 * * * *',
  },
  providers: {
    grouplink: {
      baseUrl: process.env.GROUPLINK_BASE_URL,
      apiToken: process.env.GROUPLINK_API_TOKEN,
      webhookSecret: process.env.GROUPLINK_WEBHOOK_SECRET,
    } as ProviderEnvConfig,
    tim: {
      baseUrl: process.env.TIM_BASE_URL,
      apiToken: process.env.TIM_API_TOKEN,
    } as ProviderEnvConfig,
    metam: {
      baseUrl: process.env.METAM_BASE_URL,
      apiToken: process.env.METAM_API_TOKEN,
    } as ProviderEnvConfig,
  },
  alerts: {
    emailFrom: process.env.ALERT_EMAIL_FROM ?? 'alertas@sigmapi.local',
    smtpUrl: process.env.SMTP_URL,
  },
  push: {
    /** Contato informado aos serviços de push (Google, Apple, Mozilla): https:// ou mailto:. */
    contact: process.env.PUSH_CONTACT || (process.env.SIGMAPI_DOMAIN ? `https://${process.env.SIGMAPI_DOMAIN}` : 'https://sigmapi.com.br'),
  },
  mail: {
    /** Cifra as senhas de e-mail guardadas no banco. Se mudar, elas precisam ser informadas de novo. */
    secretKey: process.env.SECRETS_KEY || process.env.JWT_SECRET || process.env.ADMIN_API_KEY,
    /** Serviço de envio (Resend). A porta 2465 existe porque a hospedagem bloqueia 25, 465 e 587. */
    providerApi: process.env.MAIL_PROVIDER_API ?? 'https://api.resend.com',
    providerSmtp: { host: process.env.MAIL_PROVIDER_SMTP_HOST ?? 'smtp.resend.com', port: parseInt(process.env.MAIL_PROVIDER_SMTP_PORT ?? '2465', 10) },
  },
  leads: {
    /** Para onde vão os pedidos de orçamento do site (além do painel). Padrão: ADMIN_EMAIL. */
    emailTo: process.env.LEADS_EMAIL_TO || process.env.ADMIN_EMAIL,
  },
  notifications: {
    /** Horário do resumo diário dos condomínios (cron, fuso APP_TIMEZONE). "off" desliga. */
    digestCron: process.env.DIGEST_CRON ?? '0 7 * * *',
  },
});
