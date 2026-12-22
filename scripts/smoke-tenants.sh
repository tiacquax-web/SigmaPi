#!/usr/bin/env bash
# Teste de fumaça do isolamento entre empresas (usado no CI).
# Cria uma empresa, recebe uma leitura pelo webhook de entrada dela e confere que
# só ela enxerga o dispositivo (a empresa da plataforma não).
set -euo pipefail
API=${API:-http://localhost:3000/api}
KEY=${ADMIN_API_KEY:?defina ADMIN_API_KEY}
SLUG="smoke-$(date +%s)"
json() { node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const j=JSON.parse(s);console.log(eval('j'+process.argv[1]))})" "$1"; }

curl -sf "$API/platform/tenants" -H "x-admin-key: $KEY" -H 'content-type: application/json' \
  -d "{\"name\":\"Empresa $SLUG\",\"slug\":\"$SLUG\",\"adminName\":\"Teste\",\"adminEmail\":\"$SLUG@example.com\",\"adminPassword\":\"senha-smoke-123\",\"limits\":{\"maxCondominiums\":1}}" >/dev/null
TOKEN=$(curl -sf "$API/auth/login" -H 'content-type: application/json' -d "{\"email\":\"$SLUG@example.com\",\"password\":\"senha-smoke-123\"}" | json .token)
AUTH="Authorization: Bearer $TOKEN"

CONN=$(curl -sf "$API/admin/connections" -H "$AUTH" -H 'content-type: application/json' \
  -d '{"name":"Smoke","providerCode":"grouplink","settings":{"webhookAuth":"none","fieldMap":{"list":"data","deviceId":"deviceId","time":"timestamp","metric":"type","value":"value","unit":"unit"}}}' | json .id)
NOW=$(date -u +%FT%TZ)
curl -sf "$API/integrations/webhooks/$CONN" -H 'content-type: application/json' \
  -d "{\"data\":[{\"deviceId\":\"SMOKE-1\",\"type\":\"volume\",\"value\":1.5,\"unit\":\"m3\",\"timestamp\":\"$NOW\"}]}" >/dev/null

MINE=$(curl -sf "$API/admin/devices" -H "$AUTH" | json .total)
DEV=$(curl -sf "$API/admin/devices" -H "$AUTH" | json '.items[0].id')
READINGS=$(curl -sf "$API/admin/devices/$DEV/readings" -H "$AUTH" | json .length)
PLATFORM_SEES=$(curl -sf "$API/admin/devices?search=SMOKE-1" -H "x-admin-key: $KEY" | json '.items.filter(d=>d.externalId==="SMOKE-1").length')
OTHER=$(curl -s -o /dev/null -w '%{http_code}' "$API/admin/devices/$DEV" -H "x-admin-key: $KEY")
curl -sf "$API/admin/condominiums" -H "$AUTH" -H 'content-type: application/json' -d '{"name":"Cond 1"}' >/dev/null
LIMIT=$(curl -s -o /dev/null -w '%{http_code}' "$API/admin/condominiums" -H "$AUTH" -H 'content-type: application/json' -d '{"name":"Cond 2"}')

echo "empresa: $MINE dispositivo(s), $READINGS leitura(s); plataforma vê $PLATFORM_SEES; acesso direto da plataforma: HTTP $OTHER; 2º condomínio: HTTP $LIMIT"
[ "$MINE" = 1 ] && [ "$READINGS" -ge 1 ] && [ "$PLATFORM_SEES" = 0 ] && [ "$OTHER" = 404 ] && [ "$LIMIT" = 403 ] || exit 1

# Marca: condomínio sem marca usa a da empresa; com logo próprio usa o dele; outra empresa não acessa.
CONDO=$(curl -sf "$API/admin/condominiums" -H "$AUTH" | json '[0].id')
B="$API/admin/condominiums/$CONDO/branding"
curl -sf -X PATCH "$API/admin/tenant" -H "$AUTH" -H 'content-type: application/json' \
  -d '{"branding":{"productName":"Marca Smoke","primaryColor":"#0f9d58"},"profile":{"document":"11.111.111/0001-11","phone":"1140000000"}}' >/dev/null
HERDA=$(curl -sf "$B" -H "$AUTH" | json '.resolved.displayName')
# Logo de ~130 KB: também confere o limite do corpo da requisição.
node -e 'const z=require("zlib"),c=(t,d)=>{const b=Buffer.concat([Buffer.from(t),d]),l=Buffer.alloc(4),r=Buffer.alloc(4);l.writeUInt32BE(d.length);r.writeUInt32BE(z.crc32(b));return Buffer.concat([l,b,r])};
const n=208,h=Buffer.alloc(13);h.writeUInt32BE(n,0);h.writeUInt32BE(n,4);h[8]=8;h[9]=2;const px=require("crypto").randomBytes(n*(1+n*3));for(let y=0;y<n;y++)px[y*(1+n*3)]=0;
const png=Buffer.concat([Buffer.from("89504e470d0a1a0a","hex"),c("IHDR",h),c("IDAT",z.deflateSync(px)),c("IEND",Buffer.alloc(0))]);
console.log(JSON.stringify({branding:{logoUrl:"data:image/png;base64,"+png.toString("base64")},profile:{document:"22",city:"Santos",state:"SP"}}))' >/tmp/smoke-marca.json
PROPRIA=$(curl -sf -X PATCH "$B" -H "$AUTH" -H 'content-type: application/json' -d @/tmp/smoke-marca.json | json '.resolved.displayName')
CIDADE=$(curl -sf "$API/admin/condominiums/$CONDO" -H "$AUTH" | json .city)
SEM_LOGO_NA_LISTA=$(curl -sf "$API/admin/condominiums" -H "$AUTH" | json '[0].branding===undefined')
FORA=$(curl -s -o /dev/null -w '%{http_code}' "$B" -H "x-admin-key: $KEY")
echo "marca: herda '$HERDA', própria '$PROPRIA', cidade $CIDADE, outra empresa: HTTP $FORA"
[ "$HERDA" = "Marca Smoke" ] && [ "$PROPRIA" = "Cond 1" ] && [ "$CIDADE" = Santos ] && [ "$SEM_LOGO_NA_LISTA" = true ] && [ "$FORA" = 404 ] || exit 1

# Documentos com a marca: PDF e Excel do condomínio e dos relatórios da empresa.
magic() { curl -sf "$1" -H "$AUTH" -o /tmp/smoke-doc && od -An -tx1 -N4 /tmp/smoke-doc | tr -d " \n"; }
PDF=$(magic "$API/admin/condominiums/$CONDO/consumption?format=pdf")
XLSX=$(magic "$API/admin/condominiums/$CONDO/consumption?format=xlsx")
REL=$(magic "$API/admin/reports/consumption?format=pdf")
echo "documentos: pdf $PDF, xlsx $XLSX, relatório $REL"
[ "$PDF" = 25504446 ] && [ "$XLSX" = 504b0304 ] && [ "$REL" = 25504446 ] || exit 1
