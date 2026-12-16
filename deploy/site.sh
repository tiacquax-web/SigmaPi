#!/usr/bin/env bash
# Coloca no ar o site institucional do SigmaPi (pasta site/) num endereço próprio, com HTTPS.
# O painel continua no endereço do SIGMAPI_DOMAIN (troque com o deploy/dominio.sh).
#
#   sudo /opt/sigmapi/deploy/site.sh --provisorio
#       site em https://www.<ip-com-traços>.sslip.io, para ver antes de ter domínio
#   sudo /opt/sigmapi/deploy/site.sh sigmapi.com.br www.sigmapi.com.br
#       site no domínio (crie antes no Registro.br um registro A de cada nome para o IP do servidor)
#
# Opções (podem vir junto):
#   --painel https://app.sigmapi.com.br   endereço do botão "Acessar" (padrão: o SIGMAPI_DOMAIN atual)
#   --whatsapp 5511999999999              botão de WhatsApp no site (só números, com DDI e DDD)
#   --email contato@sigmapi.com.br        e-mail comercial no rodapé
#   --pedidos-para voce@empresa.com.br    para onde vão os e-mails dos pedidos de orçamento
#   --forcar                              não para se o DNS ainda não apontar para o servidor
set -euo pipefail
APP_DIR=/opt/sigmapi
cd "$APP_DIR"
[ $# -ge 1 ] || { sed -n '2,17p' "$0"; exit 1; }

IP=${SERVER_IP:-}; [ -n "$IP" ] || IP=$(curl -fsS --max-time 3 http://169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address 2>/dev/null \
  || curl -fsS --max-time 5 https://api.ipify.org)
FORCAR=0; PAINEL=""; WHATS=""; EMAIL=""; PEDIDOS=""; NOMES=()
while [ $# -gt 0 ]; do
  case "$1" in
    --forcar) FORCAR=1 ;;
    --provisorio) NOMES+=("www.${IP//./-}.sslip.io") ;;
    --painel) PAINEL=${2:?informe o endereço do painel}; shift ;;
    --whatsapp) WHATS=$(echo "${2:-}" | tr -cd '0-9'); shift ;;
    --email) EMAIL=${2:-}; shift ;;
    --pedidos-para) PEDIDOS=${2:-}; shift ;;
    *)
      d=$(echo "$1" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#/.*$##')
      [[ "$d" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || { echo "Nome inválido: $1"; exit 1; }
      NOMES+=("$d") ;;
  esac
  shift
done

for v in "$EMAIL" "$PEDIDOS"; do
  [ -z "$v" ] || [[ "$v" =~ ^[^[:space:]\"\'\<\>@]+@[^[:space:]\"\'\<\>@]+\.[a-z]{2,}$ ]] || { echo "E-mail inválido: $v"; exit 1; }
done

set_env() { # set_env CHAVE valor: troca a linha do .env ou acrescenta no fim
  if grep -q "^$1=" .env; then sed -i "s#^$1=.*#$1=$2#" .env; else echo "$1=$2" >> .env; fi
}

cp .env ".env.bak-$(date +%F-%H%M%S)"

if [ ${#NOMES[@]} -ge 1 ]; then
  # O certificado só sai se o nome já apontar para este servidor.
  for d in "${NOMES[@]}"; do
    DNS=$(getent ahostsv4 "$d" 2>/dev/null | awk 'NR==1{print $1}' || true)
    if [ "$DNS" != "$IP" ]; then
      echo "O nome $d aponta para '${DNS:-nenhum IP}', mas este servidor é $IP."
      echo "Crie (ou corrija) o registro A de $d com o valor $IP e tente de novo daqui a alguns minutos."
      [ "$FORCAR" = 1 ] || exit 1
    fi
  done
  set_env SIGMAPI_SITE_DOMAIN "$(IFS=,; echo "${NOMES[*]}" | sed 's/,/, /g')"
fi

if [ -z "$PAINEL" ] && ! grep -q '^SIGMAPI_PANEL_URL=https' .env; then
  PAINEL="https://$(grep '^SIGMAPI_DOMAIN=' .env | cut -d= -f2 | cut -d, -f1 | tr -d ' ')"
fi
if [ -n "$PAINEL" ]; then
  PAINEL=$(echo "$PAINEL" | sed -E 's#/+$##')
  [[ "$PAINEL" =~ ^https?://[A-Za-z0-9.:-]+$ ]] || PAINEL="https://$(echo "$PAINEL" | sed -E 's#^https?://##')"
  [[ "$PAINEL" =~ ^https?://[A-Za-z0-9.:-]+$ ]] || { echo "Endereço do painel inválido: $PAINEL"; exit 1; }
  set_env SIGMAPI_PANEL_URL "$PAINEL"
fi
[ -z "$WHATS" ] || set_env SITE_WHATSAPP "$WHATS"
[ -z "$EMAIL" ] || set_env SITE_EMAIL "$EMAIL"
[ -z "$PEDIDOS" ] || set_env LEADS_EMAIL_TO "$PEDIDOS"

SITE=$(grep '^SIGMAPI_SITE_DOMAIN=' .env | cut -d= -f2 | cut -d, -f1 | tr -d ' ' || true)
[ -n "$SITE" ] || { echo "Informe o endereço do site (ou --provisorio)."; exit 1; }

# A API relê o .env (e-mail dos pedidos); o Caddy passa a servir o site.
docker compose -f deploy/docker-compose.prod.yml --env-file .env up -d --no-deps --force-recreate api caddy

echo "Emitindo o certificado HTTPS para ${SITE}..."
for _ in $(seq 1 30); do
  if curl -fsS --max-time 5 "https://${SITE}/config.js" >/dev/null 2>&1; then
    echo "Pronto: site em https://${SITE}  (botão Acessar leva a $(grep '^SIGMAPI_PANEL_URL=' .env | cut -d= -f2))"
    exit 0
  fi
  sleep 5
done
echo "O certificado ainda não saiu. Rode sudo /opt/sigmapi/deploy/verificar.sh para ver o motivo."
exit 1
