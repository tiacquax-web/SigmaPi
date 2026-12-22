#!/usr/bin/env bash
# Tipo dos medidores (água, gás, energia) por condomínio.
#   sudo /opt/sigmapi/deploy/tipo-medidores.sh                      mostra cada condomínio, o tipo fixo e quantos medidores de cada tipo
#   sudo /opt/sigmapi/deploy/tipo-medidores.sh "east side" gas      deixa fixo como gás todo condomínio cujo nome contém "east side"
#                                                                   e corrige os medidores dele (inclusive os ainda sem unidade)
set -euo pipefail
cd /opt/sigmapi
DB_USER=$(grep "^DB_USER=" .env | cut -d= -f2); DB_NAME=$(grep "^DB_NAME=" .env | cut -d= -f2)
sql() { docker compose -f deploy/docker-compose.prod.yml --env-file .env exec -T db psql -U "${DB_USER:-sigmapi}" -d "${DB_NAME:-sigmapi}" -v ON_ERROR_STOP=1 "$@"; }

if [ $# -ge 2 ]; then
  case "$2" in water|gas|energy) ;; *) echo "Tipo deve ser water, gas ou energy"; exit 1 ;; esac
  sql -v nome="$1" -v tipo="$2" <<'SQL'
\set padrao '%' :nome '%'
BEGIN;
UPDATE condominiums SET meter_utility = :'tipo' WHERE name ILIKE :'padrao';
UPDATE meters m SET utility = :'tipo', unit = CASE WHEN :'tipo' = 'energy' THEN 'kWh' ELSE 'm3' END
 WHERE m.unit_id IN (SELECT u.id FROM units u JOIN condominiums c ON c.id = u.condominium_id WHERE c.name ILIKE :'padrao')
    OR (m.unit_id IS NULL AND m.group_name ILIKE :'padrao');
COMMIT;
SQL
fi

sql <<'SQL'
\echo
\echo 'Medidores por condomínio (tipo_fixo vazio = cada medidor com o seu tipo)'
SELECT coalesce(c.name, '(sem condomínio) ' || coalesce(m.group_name, '')) AS condominio,
       c.meter_utility AS tipo_fixo,
       count(*) FILTER (WHERE m.utility = 'water')  AS agua,
       count(*) FILTER (WHERE m.utility = 'gas')    AS gas,
       count(*) FILTER (WHERE m.utility = 'energy') AS energia,
       count(*) FILTER (WHERE m.device_id IS NULL)  AS sem_dispositivo
  FROM meters m
  LEFT JOIN units u ON u.id = m.unit_id
  LEFT JOIN condominiums c ON c.id = u.condominium_id
 GROUP BY 1, 2 ORDER BY 1;
SELECT name AS migration_tipo_fixo FROM migrations WHERE name LIKE 'CondoMeterUtility%';
SQL
