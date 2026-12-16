/*
 * Configuração do site institucional do SigmaPi.
 *
 * No servidor (Caddy), este arquivo é gerado a partir do .env (SIGMAPI_PANEL_URL, SITE_WHATSAPP,
 * SITE_EMAIL), então lá não é preciso editar nada aqui. Este arquivo vale quando o site é aberto
 * de outro lugar (Vercel, pré-visualização local).
 */
window.SIGMAPI_CONFIG = {
  // Endereço do painel (botão "Acessar"). Ex.: https://app.sigmapi.com.br
  painelUrl: 'https://167-172-20-184.sslip.io',
  // Para onde o formulário de orçamento envia. Vazio = mesmo endereço do site (/api/public/orcamentos).
  // Se o site estiver em outro servidor (ex.: Vercel), use o endereço do painel.
  apiUrl: '',
  // WhatsApp comercial só com números, com DDI e DDD. Ex.: 5511999999999. Vazio = sem botão.
  whatsapp: '',
  // E-mail comercial mostrado no rodapé. Vazio = não mostra.
  email: '',
};
