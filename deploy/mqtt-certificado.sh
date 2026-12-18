#!/usr/bin/env bash
# Certificado do cliente MQTT (ex.: GroupLink), gerado e guardado só no servidor.
# A chave privada nunca sai daqui: o que vai para o provedor é só o pedido (CSR), que é público.
#
#   sudo /opt/sigmapi/deploy/mqtt-certificado.sh pedido [provedor]       # gera a chave e o CSR
#   sudo /opt/sigmapi/deploy/mqtt-certificado.sh certificado [provedor]  # cola o certificado recebido
#   sudo /opt/sigmapi/deploy/mqtt-certificado.sh ca [provedor]           # (se pedirem) cola a CA do broker
#
# O provedor padrão é "grouplink". Os arquivos ficam em /opt/sigmapi/mqtt/<provedor>.key|.csr|.crt
# e o SigmaPi os lê sozinho (reconecta em até 1 minuto depois de trocar o certificado).
set -euo pipefail

ACAO="${1:-}"
PROV="${2:-grouplink}"
DIR=/opt/sigmapi/mqtt
APP_UID=1000 # usuário "node" do container da API
mkdir -p "$DIR"
chmod 750 "$DIR"
chown "$APP_UID":"$APP_UID" "$DIR"

colar() {
  local destino="$1"
  echo "Cole o conteúdo inteiro (de -----BEGIN até -----END), aperte Enter e depois Ctrl+D:"
  local tmp
  tmp="$(mktemp)"
  cat > "$tmp"
  if ! openssl x509 -in "$tmp" -noout 2>/dev/null; then
    rm -f "$tmp"
    echo "Isso não parece um certificado válido. Nada foi alterado." >&2
    exit 1
  fi
  install -m 640 -o "$APP_UID" -g "$APP_UID" "$tmp" "$destino"
  rm -f "$tmp"
  openssl x509 -in "$destino" -noout -subject -enddate
}

case "$ACAO" in
  pedido)
    if [[ -f "$DIR/$PROV.key" ]]; then
      echo "Já existe uma chave em $DIR/$PROV.key; vou reaproveitar (apague-a para gerar outra)."
    else
      openssl genrsa -out "$DIR/$PROV.key" 2048 2>/dev/null
    fi
    chown "$APP_UID":"$APP_UID" "$DIR/$PROV.key"
    chmod 600 "$DIR/$PROV.key"
    openssl req -new -key "$DIR/$PROV.key" -out "$DIR/$PROV.csr" \
      -subj "/C=BR/O=${MQTT_ORG:-SigmaPi}/CN=${MQTT_CN:-sigmapi-$PROV}"
    chmod 644 "$DIR/$PROV.csr"
    echo
    echo "Pedido (CSR) salvo em $DIR/$PROV.csr. Copie TUDO abaixo, inclusive as linhas BEGIN e END:"
    echo
    cat "$DIR/$PROV.csr"
    ;;
  certificado)
    [[ -f "$DIR/$PROV.key" ]] || { echo "Gere o pedido antes: $0 pedido $PROV" >&2; exit 1; }
    colar "$DIR/$PROV.crt"
    a="$(openssl x509 -in "$DIR/$PROV.crt" -noout -pubkey | openssl sha256)"
    b="$(openssl pkey -in "$DIR/$PROV.key" -pubout | openssl sha256)"
    if [[ "$a" != "$b" ]]; then
      echo "ATENÇÃO: este certificado não combina com a chave deste servidor (foi gerado de outro CSR?)." >&2
      exit 1
    fi
    echo "Certificado instalado e conferido com a chave. O SigmaPi conecta em até 1 minuto."
    ;;
  ca)
    colar "$DIR/$PROV-ca.crt"
    echo "CA do broker instalada."
    ;;
  *)
    sed -n '2,10p' "$0"
    exit 1
    ;;
esac
