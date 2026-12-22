#!/usr/bin/env bash
# Deixa o servidor baixar as atualizações com o repositório do GitHub PRIVADO.
# Rode ANTES de tornar o repositório privado:
#
#   sudo /opt/sigmapi/deploy/repositorio-privado.sh            cria a chave e mostra o que colar no GitHub
#   sudo /opt/sigmapi/deploy/repositorio-privado.sh testar     confere a chave e passa a usá-la
#
# A chave só lê este repositório e a parte secreta não sai do servidor.
set -euo pipefail
APP_DIR=${APP_DIR:-/opt/sigmapi}
KEY=${KEY:-/root/.ssh/sigmapi_github}
cd "$APP_DIR"
REPO=$(git remote get-url origin | sed -E 's#^(https://github\.com/|git@github\.com:)##; s#\.git$##')
SSH="ssh -i $KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"

case "${1:-}" in
  "")
    mkdir -p "$(dirname "$KEY")" && chmod 700 "$(dirname "$KEY")"
    [ -f "$KEY" ] || ssh-keygen -q -t ed25519 -N '' -C sigmapi-servidor -f "$KEY"
    echo "1. Abra https://github.com/$REPO/settings/keys/new"
    echo "2. Em Title escreva: servidor. Em Key cole a linha abaixo. Deixe 'Allow write access' desmarcado."
    echo
    cat "$KEY.pub"
    echo
    echo "3. Clique em Add key e rode: sudo $APP_DIR/deploy/repositorio-privado.sh testar"
    ;;
  testar)
    [ -f "$KEY" ] || { echo "Rode primeiro sem 'testar', para criar a chave."; exit 1; }
    if ! GIT_SSH_COMMAND="$SSH" git ls-remote "git@github.com:$REPO.git" refs/heads/main >/dev/null; then
      echo "O GitHub ainda não aceitou a chave. Confira o passo 2. Nada mudou no servidor."
      exit 1
    fi
    git config core.sshCommand "$SSH"
    git remote set-url origin "git@github.com:$REPO.git"
    echo "Pronto: o atualizar.sh já usa a chave. Agora o repositório pode ficar privado."
    ;;
  *) sed -n '2,9p' "$0"; exit 1 ;;
esac
