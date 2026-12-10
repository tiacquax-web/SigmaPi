#!/usr/bin/env bash
# Diz, em português, se o SigmaPi está no ar e o que falta.
#   sudo /opt/sigmapi/deploy/verificar.sh
set -uo pipefail
APP_DIR=/opt/sigmapi
ok()   { echo "  [OK]  $*"; }
erro() { echo "  [!!]  $*"; PROBLEMA=1; }
PROBLEMA=0

IP=$(curl -fsS --max-time 3 http://169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address 2>/dev/null \
  || curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || echo "?")
echo "SigmaPi: verificação do servidor"
echo "  IP deste servidor: $IP"

if [ ! -f "$APP_DIR/.env" ]; then
  erro "A instalação não terminou (falta $APP_DIR/.env)."
  echo "        Últimas linhas do log da instalação:"
  tail -n 15 /var/log/sigmapi-instalar.log 2>/dev/null | sed 's/^/        /'
  echo "        Para tentar de novo: sudo ADMIN_EMAIL=seu@email bash /root/instalar.sh"
  exit 1
fi
cd "$APP_DIR"
DOMAIN=$(grep '^SIGMAPI_DOMAIN=' .env | cut -d= -f2- | cut -d, -f1 | tr -d ' ')
echo "  Endereço configurado: https://$DOMAIN"
C="docker compose -f deploy/docker-compose.prod.yml --env-file .env"

for s in db api caddy; do
  st=$($C ps --format '{{.State}} {{.Health}}' "$s" 2>/dev/null | head -1)
  case "$st" in
    running*unhealthy*) erro "Serviço $s está com problema ($st). Logs: $C logs --tail 50 $s" ;;
    running*) ok "Serviço $s ligado" ;;
    *) erro "Serviço $s parado. Para subir: sudo /opt/sigmapi/deploy/atualizar.sh" ;;
  esac
done

if $C exec -T api wget -qO- http://localhost:3000/api/health >/dev/null 2>&1; then
  ok "A API responde dentro do servidor"
else
  erro "A API não responde. Logs: $C logs --tail 80 api"
fi

DNS=$(getent ahostsv4 "$DOMAIN" 2>/dev/null | awk 'NR==1{print $1}')
if [ "$DNS" = "$IP" ]; then
  ok "O domínio $DOMAIN aponta para este servidor"
else
  erro "O domínio $DOMAIN aponta para '${DNS:-nenhum IP}', e não para $IP. Confira o registro A no DNS (pode levar algumas horas para valer)."
fi

if curl -fsS --max-time 10 "https://$DOMAIN/api/health" >/dev/null 2>&1; then
  ok "O site abre pela internet com HTTPS: https://$DOMAIN"
else
  erro "O site ainda não abre com HTTPS em https://$DOMAIN. Logs do certificado: $C logs --tail 50 caddy"
fi

echo
if [ "$PROBLEMA" = 0 ]; then echo "Tudo certo. Painel: https://$DOMAIN"; else echo "Há itens marcados com [!!] acima."; fi
[ -f /root/sigmapi-acesso.txt ] && echo "Login e senha iniciais: cat /root/sigmapi-acesso.txt"
exit "$PROBLEMA"
