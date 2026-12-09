#!/usr/bin/env bash
# Cópia do banco (pg_dump) em /opt/sigmapi/backups, mantendo os últimos 7 dias.
# Para restaurar: sudo /opt/sigmapi/deploy/restaurar.sh backups/ARQUIVO.dump
set -euo pipefail
cd /opt/sigmapi
DB_USER=$(grep "^DB_USER=" .env | cut -d= -f2); DB_NAME=$(grep "^DB_NAME=" .env | cut -d= -f2)
FILE="backups/sigmapi-$(date +%F-%H%M).dump"
docker compose -f deploy/docker-compose.prod.yml --env-file .env exec -T db \
  pg_dump -U "${DB_USER:-sigmapi}" -d "${DB_NAME:-sigmapi}" --no-owner -Fc 2>/dev/null > "$FILE"
find backups -name 'sigmapi-*.dump' -mtime +7 -delete
echo "$(date) backup ok: $FILE ($(du -h "$FILE" | cut -f1))"
