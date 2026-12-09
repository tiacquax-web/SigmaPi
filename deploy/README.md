# Colocar o SigmaPi no ar (DigitalOcean)

## Por que DigitalOcean e não Vercel

O SigmaPi fica ligado o tempo todo: busca os arquivos da GroupLink a cada 5 minutos, calcula
consumo, dispara alertas e mantém o painel atualizado ao vivo (Socket.IO). Também precisa de um
banco PostgreSQL/TimescaleDB. A Vercel roda sites e funções que acordam só quando alguém acessa e
dormem logo depois, sem tarefas agendadas a cada minuto nem conexões abertas, e não tem banco
Postgres próprio. Por isso o SigmaPi vai inteiro (API, painel e banco) num servidor da DigitalOcean
(um **Droplet**). O painel web já é servido pela própria API, então a Vercel não é necessária.

## Quanto custa (preços de dezembro de 2026)

| Item | Para quê | US$/mês |
| --- | --- | --- |
| Droplet Basic 2 GB (1 vCPU, 50 GB) | API, painel e banco | 12,00 |
| Backups semanais do Droplet (20%) | cópia do servidor inteiro | 2,40 |
| Spaces (opcional) | bucket onde a GroupLink grava os arquivos | 5,00 |

Contas novas costumam receber **US$ 200 de crédito por 60 dias**. Além do backup do Droplet,
o servidor faz uma cópia do banco todo dia às 3h (guarda 7 dias em `/opt/sigmapi/backups`).

## Passo a passo

### 1. Criar a conta e o servidor (uns 15 minutos)

1. Crie a conta em [digitalocean.com](https://www.digitalocean.com) e cadastre o cartão.
2. Clique em **Create > Droplets**.
3. **Region:** New York (NYC3) ou Toronto (TOR1). A DigitalOcean não tem região no Brasil; a
   diferença de velocidade não afeta o SigmaPi.
4. **Image:** Ubuntu 24.04 (LTS).
5. **Size:** Basic > Regular > **US$ 12/mês (2 GB)**.
6. **Authentication:** Password (crie uma senha forte e guarde) ou SSH key, se já usa.
7. Marque **Enable automated backups** (semanal).
8. Em **Advanced options > Add initialization scripts (free)**, cole o texto abaixo trocando o
   e-mail pelo seu (é o login do painel):

   ```bash
   #!/bin/bash
   export ADMIN_EMAIL="seu-email@exemplo.com"
   export SIGMAPI_DOMAIN=""
   curl -fsSL https://raw.githubusercontent.com/tiacquax-web/SigmaPi/main/deploy/instalar.sh -o /root/instalar.sh
   bash /root/instalar.sh
   ```

9. **Hostname:** `sigmapi`. Clique em **Create Droplet**.

### 2. Pegar o endereço e a senha (depois de uns 10 minutos)

1. Abra o Droplet e clique em **Access > Launch Droplet Console**.
2. Digite `cat /root/sigmapi-acesso.txt` e Enter.
3. Aparecem o endereço do painel (algo como `https://164-90-1-2.sslip.io`), seu login, a senha e a
   `x-admin-key`. Guarde tudo num gerenciador de senhas e depois apague o arquivo com
   `rm /root/sigmapi-acesso.txt`.

O HTTPS é automático (Let's Encrypt). O endereço `sslip.io` funciona sem comprar domínio; para usar
um domínio seu, veja "Usar um domínio próprio" abaixo.

Se o arquivo ainda não existir, a instalação não terminou: veja o andamento com
`tail -f /var/log/sigmapi-instalar.log`.

### 3. Criar o bucket para a GroupLink

A GroupLink grava os arquivos num bucket **seu**. O formulário dela oferece AWS S3, Azure Blob e
Google Cloud Storage. A credencial do tipo S3 tem campo **Endpoint**, então dá para tentar o
**DigitalOcean Spaces** (compatível com S3), que fica na mesma conta:

1. **Create > Spaces Object Storage**, mesma região do Droplet (ex.: NYC3), nome
   `sigmapi-grouplink`.
2. Em **Settings > Access Keys > Create Access Key**, crie duas chaves com acesso limitado ao
   bucket: uma **Read/Write/Delete** (para a GroupLink gravar) e uma **Read** (para o SigmaPi ler).
   O segredo só aparece uma vez: copie na hora.
3. No dashboard da GroupLink, crie a credencial **AWS S3** com a chave de gravação:
   - Endpoint: `https://nyc3.digitaloceanspaces.com` (troque `nyc3` pela região escolhida)
   - Região: `us-east-1`
   - Bucket: `sigmapi-grouplink`
4. Crie a integração Batch (Leituras dos Dispositivos + Inventário, `.csv`).

Se a GroupLink recusar o endpoint do Spaces, use o **Azure Blob Storage**: para os poucos megabytes
por mês que os arquivos ocupam, o custo fica em centavos de dólar, e a conta nova tem crédito de
US$ 200 nos primeiros 30 dias. O Azure não é grátis para sempre: depois do crédito e dos 12 meses
de serviços gratuitos, cobra pelo uso (bem pouco, neste caso). O SigmaPi lê os três tipos.

### 4. Ligar a GroupLink ao SigmaPi

No painel, em **Integrações**, crie a conexão GroupLink com destino S3 e a chave **de leitura**, ou
pela API (troque os valores):

```bash
curl -X POST https://SEU-ENDERECO/api/admin/connections \
  -H 'x-admin-key: SUA_X_ADMIN_KEY' -H 'content-type: application/json' \
  -d '{
    "providerCode": "grouplink",
    "name": "GroupLink - HRM",
    "settings": { "batch": { "driver": "s3", "bucket": "sigmapi-grouplink", "prefix": "",
                             "region": "us-east-1", "endpoint": "https://nyc3.digitaloceanspaces.com" } },
    "credentials": { "accessKeyId": "CHAVE_DE_LEITURA", "secretAccessKey": "SEGREDO_DE_LEITURA" }
  }'
```

As chaves ficam só no banco do servidor, nunca no GitHub. Para importar na hora, sem esperar os
5 minutos: `POST /api/admin/connections/:id/batch/import`.

## Manutenção

Tudo pelo Console do Droplet:

| Para | Comando |
| --- | --- |
| Atualizar para a última versão do GitHub | `sudo /opt/sigmapi/deploy/atualizar.sh` |
| Ver os logs | `cd /opt/sigmapi && docker compose -f deploy/docker-compose.prod.yml logs -f api` |
| Fazer backup agora | `sudo /opt/sigmapi/deploy/backup.sh` |
| Restaurar um backup | `sudo /opt/sigmapi/deploy/restaurar.sh backups/ARQUIVO.dump` |
| Mudar uma configuração (ex.: SMTP_URL) | `sudo nano /opt/sigmapi/.env` e depois o comando de atualizar |

### Usar um domínio próprio

1. No painel do seu domínio (Registro.br, por exemplo), crie um registro **A** de
   `painel.suaempresa.com.br` apontando para o IP do Droplet.
2. No Console: `sudo nano /opt/sigmapi/.env`, troque `SIGMAPI_DOMAIN=` pelo domínio novo, salve e
   rode `sudo /opt/sigmapi/deploy/atualizar.sh`. O certificado HTTPS sai sozinho.

## O que fica onde

- `deploy/docker-compose.prod.yml`: banco TimescaleDB (sem porta aberta na internet), API e Caddy.
- `deploy/Caddyfile`: HTTPS automático e repasse para a API (inclui WebSocket do painel ao vivo).
- `deploy/instalar.sh`: prepara o servidor (Docker, firewall, swap), gera os segredos em
  `/opt/sigmapi/.env` e sobe tudo. Pode rodar de novo sem perder dados nem trocar senhas.
- `deploy/atualizar.sh`, `deploy/backup.sh`, `deploy/restaurar.sh`: manutenção.
