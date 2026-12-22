#!/usr/bin/env bash
# Teste de fumaça do e-mail por empresa (usado no CI): sobe um serviço de envio e um servidor SMTP
# simulados, com certificado próprio, e uma API só para o teste. Precisa de root (sudo) para criar
# o endereço "público" 203.0.113.5 na máquina. Requer dist/ pronto e o banco no ar.
set -euo pipefail
cd "$(dirname "$0")/.."
SUDO=$([ "$(id -u)" = 0 ] || echo sudo)
DIR=$(mktemp -d)
trap 'kill $(jobs -p) 2>/dev/null || true; rm -rf "$DIR"' EXIT
$SUDO ip addr replace 203.0.113.5/32 dev lo
grep -q smtp.propria.test /etc/hosts || echo '203.0.113.5 smtp.propria.test
127.0.0.1 smtp.servico.test smtp.interna.test' | $SUDO tee -a /etc/hosts >/dev/null
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=smoke -keyout "$DIR/key.pem" -out "$DIR/cert.pem" \
  -addext 'subjectAltName=DNS:smtp.servico.test,DNS:smtp.propria.test' 2>/dev/null
export ADMIN_API_KEY=${ADMIN_API_KEY:-ci} ADMIN_EMAIL=${ADMIN_EMAIL:-ci@sigmapi.local} ADMIN_PASSWORD=${ADMIN_PASSWORD:-senha-do-ci-123}
export SMTP_URL= LEADS_EMAIL_TO=equipe@exemplo.com CERT_DIR=$DIR PORT=3055 API=http://localhost:3055/api
export NODE_EXTRA_CA_CERTS=$DIR/cert.pem MAIL_PROVIDER_API=http://127.0.0.1:3056 MAIL_PROVIDER_SMTP_HOST=smtp.servico.test
DIGEST_CRON=off node dist/main.js >"$DIR/api.log" 2>&1 &
for _ in $(seq 1 40); do curl -sf "$API/health" >/dev/null && break; sleep 0.5; done
node scripts/smoke-email.mjs || { tail -30 "$DIR/api.log"; exit 1; }
