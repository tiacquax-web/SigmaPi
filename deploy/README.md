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
| Resend (e-mails) | até 100 e-mails por dia, 3.000 por mês e 3 domínios | 0,00 |
| Resend Pro (quando passar disso) | 50.000 e-mails por mês, 10 domínios | 20,00 |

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
um domínio seu, veja "Endereço próprio (Registro.br)" abaixo.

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
    "name": "GroupLink - Condomínios",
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
| Preparar o servidor para o repositório privado (antes de mudar no GitHub) | `sudo /opt/sigmapi/deploy/repositorio-privado.sh` |
| Ver/fixar o tipo dos medidores (água, gás, energia) por condomínio | `sudo /opt/sigmapi/deploy/tipo-medidores.sh` ou `sudo /opt/sigmapi/deploy/tipo-medidores.sh "jardim" gas` |
| Restaurar um backup | `sudo /opt/sigmapi/deploy/restaurar.sh backups/ARQUIVO.dump` |
| Ver se está tudo no ar | `sudo /opt/sigmapi/deploy/verificar.sh` |
| Trocar o endereço (domínio) | `sudo /opt/sigmapi/deploy/dominio.sh seu.dominio.com.br` |
| Mudar uma configuração (ex.: DIGEST_CRON) | `sudo nano /opt/sigmapi/.env` e depois o comando de atualizar |

## Endereço próprio (Registro.br)

### 1. Conferir se o site está no ar

1. No painel da DigitalOcean, abra o Droplet e anote o **IP** (ipv4, algo como `164.90.1.2`).
2. Clique em **Access > Launch Droplet Console** e rode:

   ```bash
   sudo /opt/sigmapi/deploy/verificar.sh
   ```

   Ele mostra `[OK]` ou `[!!]` em cada item e diz o que fazer. Se tudo estiver `[OK]`, abra no
   navegador o endereço que ele mostra (ex.: `https://164-90-1-2.sslip.io`) e entre com o login de
   `cat /root/sigmapi-acesso.txt`.

   Se aparecer "comando não encontrado", o servidor foi instalado antes desta versão: rode antes
   `cd /opt/sigmapi && sudo git pull` e repita.

### 2. Registrar o domínio

1. Entre em [registro.br](https://registro.br), pesquise o nome (ex.: `sigmapi.com.br`) e, se
   estiver livre, clique em **Registrar**. Precisa de CPF ou CNPJ; o `.com.br` custa cerca de
   R$ 40 por ano (o site mostra o valor exato) e aceita Pix, boleto ou cartão.
2. Espere o pagamento ser confirmado (o domínio aparece como "Publicado" na lista).

### 3. Apontar o domínio para o servidor

1. No Registro.br, abra o domínio e, em **DNS**, clique em **Configurar zona DNS** (ou
   "Configurar endereçamento") e escolha **Modo avançado**. Confirme e espere alguns minutos.
2. Clique em **Nova entrada** e crie três registros, todos com o IP do Droplet:
   - Tipo **A**, nome vazio (o próprio `sigmapi.com.br`): o **site institucional**.
   - Tipo **A**, nome `www`: o site também em `www.sigmapi.com.br`.
   - Tipo **A**, nome `app`: o **painel** em `app.sigmapi.com.br`.
3. Clique em **Salvar alterações**. Costuma valer em minutos, mas pode levar algumas horas.

### 4. Ligar o HTTPS no domínio

No Console do Droplet, troque pelo seu domínio e rode os dois comandos (painel e site):

```bash
cd /opt/sigmapi && sudo git pull
sudo /opt/sigmapi/deploy/dominio.sh app.sigmapi.com.br
sudo /opt/sigmapi/deploy/site.sh sigmapi.com.br www.sigmapi.com.br --painel https://app.sigmapi.com.br
```

Cada comando confere se o DNS já aponta para o servidor (se ainda não, ele avisa e não muda nada),
troca o endereço e emite o certificado HTTPS (cadeado) sozinho, que também se renova sozinho. O
endereço `sslip.io` do painel deixa de ser usado; para voltar a ele:
`sudo /opt/sigmapi/deploy/dominio.sh --provisorio`.

Quem preferir o painel no domínio principal (sem site) pode rodar só
`sudo /opt/sigmapi/deploy/dominio.sh sigmapi.com.br www.sigmapi.com.br`.

## E-mail do SigmaPi

A DigitalOcean bloqueia as portas de e-mail 25, 465 e 587, então os envios saem por um serviço próprio
para isso, o Resend, que atende em outra porta. Leva uns 15 minutos:

1. Crie a conta em [resend.com](https://resend.com) (o plano grátis basta para começar).
2. Em **API Keys**, clique em **Create API Key**, escolha a permissão **Full access** e copie a chave
   (começa com `re_`; ela só aparece uma vez).
3. No painel do SigmaPi, com o login da plataforma, abra **E-mail de envio › Serviço de envio**, cole a
   chave e clique em **Salvar chave**.
4. Em **E-mail do remetente**, escreva `avisos@sigmapi.com.br` e clique em **Continuar**. Aparecem os
   registros a criar no DNS, com botão de copiar.
5. No [Registro.br](https://registro.br), abra o domínio, entre em **Configurar zona DNS**, clique em
   **Nova entrada** para cada registro e depois em **Salvar alterações**. Não apague os registros que já
   existem.
6. Volte ao SigmaPi e clique em **Já criei, verificar**. Pode levar de minutos a algumas horas.
7. Com o domínio confirmado, clique em **Usar esta opção** e mande um teste no quadro ao lado.

O plano grátis para em **100 e-mails por dia**: serve para testes, alertas e resumos. Para enviar filipetas
a um condomínio inteiro, passe para o plano Pro antes.

O endereço `avisos@` só envia; as respostas de quem recebe vão para o e-mail de suporte da empresa.
As empresas clientes já saem por ele e, se quiserem, trocam para o próprio na mesma tela, no login delas.

## Site institucional

O site de apresentação fica na pasta `site/` (HTML, CSS e imagens, sem build) e é servido pelo
próprio Caddy, no mesmo servidor. Páginas: `index.html` (empresas de medição e administradoras),
`condominios.html` (condomínios e síndicos) e `integracoes.html` (entradas, API e webhooks, com link
para a documentação em `/docs` do painel). O botão **Acessar** leva ao painel e o formulário **Solicitar
orçamento** grava o pedido no banco.

- **Ver antes de ter domínio:** `sudo /opt/sigmapi/deploy/site.sh --provisorio` publica o site em
  `https://www.<ip-com-traços>.sslip.io` (o painel continua no endereço de sempre).
- **No domínio:** veja o passo 4 acima.
- **WhatsApp e e-mail comercial no site:** acrescente `--whatsapp 5511999999999` e/ou
  `--email contato@sigmapi.com.br` ao comando do site.
- **Pedidos de orçamento:** aparecem no painel em **Plataforma › Pedidos de orçamento** (só para
  a administração da plataforma), com situação e anotações. Se o envio de e-mails (`SMTP_URL`)
  estiver configurado, cada pedido também chega por e-mail para o `ADMIN_EMAIL`, ou para outro
  endereço com `--pedidos-para voce@empresa.com.br`.
- **Caso de uso:** a seção `#caso` da home está pronta e escondida (`hidden`). Quando o piloto tiver
  números reais e um depoimento autorizado, troque os textos entre colchetes e apague o `hidden`.
- **Mudar textos:** edite os arquivos `.html` da pasta `site/`. As telas do sistema ficam em `site/assets/prints/`.
- **Vercel (opcional):** o site também funciona lá (importe o repositório com *Root Directory*
  `site`, sem build). Nesse caso edite `site/config.js`: `painelUrl` com o endereço do painel e
  `apiUrl` com o mesmo endereço, para o formulário enviar os pedidos ao servidor.

## O que fica onde

- `deploy/docker-compose.prod.yml`: banco TimescaleDB (sem porta aberta na internet), API e Caddy.
- `deploy/Caddyfile`: HTTPS automático, repasse para a API (inclui WebSocket do painel ao vivo) e
  o site institucional.
- `deploy/instalar.sh`: prepara o servidor (Docker, firewall, swap), gera os segredos em
  `/opt/sigmapi/.env` e sobe tudo. Pode rodar de novo sem perder dados nem trocar senhas.
- `deploy/verificar.sh`: diagnóstico em português. `deploy/dominio.sh`: troca o endereço e o HTTPS.
- `deploy/site.sh`: publica o site institucional (`site/`) no endereço dele.
- `deploy/atualizar.sh`, `deploy/backup.sh`, `deploy/restaurar.sh`: manutenção.
