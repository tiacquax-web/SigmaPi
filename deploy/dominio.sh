#!/usr/bin/env bash
# Troca o endereço do SigmaPi para um domínio seu e emite o certificado HTTPS.
# Antes, crie no DNS (Registro.br) um registro A de cada nome apontando para o IP deste servidor.
#   sudo /opt/sigmapi/deploy/dominio.sh sigmapi.com.br www.sigmapi.com.br
#   sudo /opt/sigmapi/deploy/dominio.sh painel.suaempresa.com.br
# Para voltar ao endereço provisório: sudo /opt/sigmapi/deploy/dominio.sh --provisorio
set -euo pipefail
APP_DIR=/opt/sigmapi
cd "$APP_DIR"
[ $# -ge 1 ] || { sed -n '2,7p' "$0"; exit 1; }

IP=${SERVER_IP:-}; [ -n "$IP" ] || IP=$(curl -fsS --max-time 3 http://169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address 2>/dev/null \
  || curl -fsS --max-time 5 https://api.ipify.org)
FORCAR=0
NOMES=()
for a in "$@"; do
  case "$a" in
    --forcar) FORCAR=1 ;;
    --provisorio) NOMES+=("${IP//./-}.sslip.io") ;;
    *)
      d=$(echo "$a" | tr 'A-Z' 'a-z' | sed -E 's#^https?://##; s#/.*$##')
      [[ "$d" =~ ^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$ ]] || { echo "Nome inválido: $a"; exit 1; }
      NOMES+=("$d") ;;
  esac
done
[ ${#NOMES[@]} -ge 1 ] || { echo "Informe o domínio."; exit 1; }

# O certificado só sai se o domínio já apontar para este servidor.
for d in "${NOMES[@]}"; do
  DNS=$(getent ahostsv4 "$d" 2>/dev/null | awk 'NR==1{print $1}' || true)
  if [ "$DNS" != "$IP" ]; then
    echo "O nome $d aponta para '${DNS:-nenhum IP}', mas este servidor é $IP."
    echo "Crie (ou corrija) o registro A de $d com o valor $IP e tente de novo daqui a alguns minutos."
    [ "$FORCAR" = 1 ] || exit 1
  fi
done

LISTA=$(IFS=,; echo "${NOMES[*]}" | sed 's/,/, /g')
cp .env ".env.bak-$(date +%F-%H%M%S)"
sed -i "s#^SIGMAPI_DOMAIN=.*#SIGMAPI_DOMAIN=${LISTA}#" .env
# O botão "Acessar" do site institucional acompanha o novo endereço do painel.
sed -i "s#^SIGMAPI_PANEL_URL=.*#SIGMAPI_PANEL_URL=https://${NOMES[0]}#" .env
sed -i "s#^ALERT_EMAIL_FROM=alertas@.*sslip\.io\$#ALERT_EMAIL_FROM=alertas@${NOMES[0]}#" .env
docker compose -f deploy/docker-compose.prod.yml --env-file .env up -d --no-deps --force-recreate caddy

echo "Emitindo o certificado HTTPS para ${LISTA}..."
for _ in $(seq 1 30); do
  if curl -fsS --max-time 5 "https://${NOMES[0]}/api/health" >/dev/null 2>&1; then
    echo "Pronto: https://${NOMES[0]}"
    exit 0
  fi
  sleep 5
done
echo "O certificado ainda não saiu. Rode sudo /opt/sigmapi/deploy/verificar.sh para ver o motivo."
exit 1
