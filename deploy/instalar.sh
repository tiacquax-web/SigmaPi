#!/usr/bin/env bash
# Instala o SigmaPi num Droplet Ubuntu novo da DigitalOcean (roda como root).
#
# Jeito mais fácil: ao criar o Droplet, em "Advanced options > Add initialization scripts
# (User data)", cole:
#
#   #!/bin/bash
#   export ADMIN_EMAIL="seu-email@exemplo.com"
#   export SIGMAPI_DOMAIN=""   # opcional, ex.: painel.suaempresa.com.br (DNS apontando p/ o Droplet)
#   curl -fsSL https://raw.githubusercontent.com/tiacquax-web/SigmaPi/main/deploy/instalar.sh -o /root/instalar.sh
#   bash /root/instalar.sh
#
# Leva uns 10 minutos. A senha do painel fica em /root/sigmapi-acesso.txt
# (abra o Console do Droplet e rode: cat /root/sigmapi-acesso.txt).
# Pode rodar de novo sem perder nada: não troca senhas nem apaga o banco.
set -euo pipefail
exec > >(tee -a /var/log/sigmapi-instalar.log) 2>&1

APP_DIR=/opt/sigmapi
REPO_URL="${REPO_URL:-https://github.com/tiacquax-web/SigmaPi.git}"
BRANCH="${BRANCH:-main}"
export DEBIAN_FRONTEND=noninteractive
export HOME="${HOME:-/root}"

echo "==> SigmaPi: instalação iniciada em $(date)"

# 1. Memória extra (swap) para o build não faltar memória em Droplets pequenos.
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# 2. Docker, git e firewall (só SSH, HTTP e HTTPS abertos).
apt-get update -y
apt-get install -y ca-certificates curl git openssl ufw
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sh
fi
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp
ufw --force enable

# 3. Código.
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch --depth 1 origin "$BRANCH" && git -C "$APP_DIR" reset --hard FETCH_HEAD
else
  git clone --depth 1 --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"
mkdir -p backups

# 4. Segredos (só na primeira vez). Ficam em /opt/sigmapi/.env, fora do git.
if [ ! -f .env ]; then
  : "${ADMIN_EMAIL:?Informe ADMIN_EMAIL (o e-mail do seu login no painel)}"
  if [ -z "${SIGMAPI_DOMAIN:-}" ]; then
    IP=$(curl -fsS http://169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address || curl -fsS https://api.ipify.org)
    SIGMAPI_DOMAIN="${IP//./-}.sslip.io"
  fi
  ADMIN_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-16)
  cat > .env <<ENV
# Gerado por deploy/instalar.sh em $(date -I). NÃO coloque este arquivo no git.
NODE_ENV=production
SIGMAPI_DOMAIN=${SIGMAPI_DOMAIN}
ACME_EMAIL=${ADMIN_EMAIL}

ADMIN_API_KEY=$(openssl rand -hex 32)
JWT_SECRET=$(openssl rand -hex 32)
SESSION_TTL_HOURS=12
ADMIN_EMAIL=${ADMIN_EMAIL}
ADMIN_PASSWORD=${ADMIN_PASSWORD}

DB_USER=sigmapi
DB_PASSWORD=$(openssl rand -hex 24)
DB_NAME=sigmapi
DB_SYNCHRONIZE=false
DB_RUN_MIGRATIONS=true

PROVIDER_SYNC_CRON=*/1 * * * *
BATCH_SYNC_CRON=*/5 * * * *
APP_TIMEZONE=America/Sao_Paulo

# E-mails: configure no painel, em "E-mail de envio". SMTP_URL só é usada enquanto isso não for feito.
ALERT_EMAIL_FROM=alertas@${SIGMAPI_DOMAIN}
SMTP_URL=
DIGEST_CRON=0 7 * * *
ENV
  chmod 600 .env
  ADMIN_KEY=$(grep '^ADMIN_API_KEY=' .env | cut -d= -f2)
  cat > /root/sigmapi-acesso.txt <<TXT
SigmaPi instalado em $(date)

Painel:       https://${SIGMAPI_DOMAIN}
Documentação: https://${SIGMAPI_DOMAIN}/docs
Login:        ${ADMIN_EMAIL}
Senha:        ${ADMIN_PASSWORD}
x-admin-key:  ${ADMIN_KEY}

Troque a senha no painel depois do primeiro acesso e guarde este conteúdo num gerenciador
de senhas. Depois apague este arquivo: rm /root/sigmapi-acesso.txt
Todos os segredos ficam em /opt/sigmapi/.env
TXT
  chmod 600 /root/sigmapi-acesso.txt
fi

# 5. Sobe tudo.
docker compose -f deploy/docker-compose.prod.yml --env-file .env up -d --build --remove-orphans

# 6. Backup diário do banco às 3h (guarda 7 dias em /opt/sigmapi/backups).
chmod +x deploy/*.sh
echo "0 3 * * * root $APP_DIR/deploy/backup.sh >> /var/log/sigmapi-backup.log 2>&1" > /etc/cron.d/sigmapi-backup

DOMAIN=$(grep '^SIGMAPI_DOMAIN=' .env | cut -d= -f2)
echo "==> Pronto. Aguardando o SigmaPi responder em https://${DOMAIN} ..."
for _ in $(seq 1 60); do
  if curl -fsS "https://${DOMAIN}/api/health" >/dev/null 2>&1; then echo "==> No ar: https://${DOMAIN}"; exit 0; fi
  sleep 10
done
echo "==> Ainda subindo. Veja: docker compose -f $APP_DIR/deploy/docker-compose.prod.yml logs -f"
