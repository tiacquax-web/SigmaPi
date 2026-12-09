#!/usr/bin/env bash
# Atualiza o SigmaPi para a última versão da main (as migrations rodam sozinhas ao iniciar).
#   sudo /opt/sigmapi/deploy/atualizar.sh
set -euo pipefail
cd /opt/sigmapi
./deploy/backup.sh
git fetch --depth 1 origin "${BRANCH:-main}" && git reset --hard FETCH_HEAD
docker compose -f deploy/docker-compose.prod.yml --env-file .env up -d --build --remove-orphans
docker image prune -f >/dev/null
echo "Atualizado para $(git log -1 --format='%h %s')"
