#!/usr/bin/env bash
# Restaura um backup feito pelo backup.sh, SUBSTITUINDO o banco atual.
#   sudo /opt/sigmapi/deploy/restaurar.sh backups/sigmapi-AAAA-MM-DD-HHMM.dump
set -euo pipefail
cd /opt/sigmapi
FILE="${1:?informe o arquivo .dump}"
DB_USER=$(grep "^DB_USER=" .env | cut -d= -f2); DB_NAME=$(grep "^DB_NAME=" .env | cut -d= -f2)
C="docker compose -f deploy/docker-compose.prod.yml --env-file .env"
$C stop api
$C exec -T db psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d postgres \
  -c "DROP DATABASE IF EXISTS \"$DB_NAME\" WITH (FORCE)" -c "CREATE DATABASE \"$DB_NAME\""
$C exec -T db psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" \
  -c "CREATE EXTENSION IF NOT EXISTS timescaledb" -c "SELECT timescaledb_pre_restore()"
# pg_restore avisa sobre objetos internos do TimescaleDB que já existem; isso é esperado.
$C exec -T db pg_restore -U "$DB_USER" -d "$DB_NAME" --no-owner < "$FILE" || true
$C exec -T db psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" -c "SELECT timescaledb_post_restore()"
$C start api
echo "Banco restaurado de $FILE"
