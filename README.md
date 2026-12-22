# SigmaPi

Plataforma de monitoramento em tempo real de **medidores** (água, energia, gás) e **reservatórios**,
integrando vários sistemas de telemetria (GroupLink primeiro, depois TIM, Metam e outros). Recebe leituras
24 horas por dia, gera **alertas**, **insights** e **relatórios**, e expõe uma **API** para os seus outros sistemas.

## Visão geral

```
 GroupLink ─┐  Batch / MQTT    ┌──────────────────────── SigmaPi ────────────────────────┐
 TIM ───────┼────────────────▶ │ Adaptadores ─▶ Ingestão ─▶ TimescaleDB (hypertable)      │
 Metam ─────┘  API (pull/cron) │                    │                                    │
                               │                    ▼  evento readings.ingested          │
                               │   Alertas ◀───────┼───────▶ Tempo real (Socket.IO)      │
                               │   Insights / Relatórios     Webhooks de saída (HMAC)    │
                               └──────────────── API pública v1 (x-api-key) ─────────────┘
                                                          │
                                              seus outros sistemas (ERP, BI, apps)
```

| Módulo | O que faz |
| --- | --- |
| `providers` | Conexões com provedores, adaptadores plugáveis, coleta periódica (pull), webhooks (push), arquivos em bucket (Batch) e MQTT |
| `devices` | Dispositivos vindos dos provedores, status online/offline e última comunicação |
| `meters` | Cadastro de medidores (código, unidade consumidora, agrupamento, multiplicador) |
| `reservoirs` | Reservatórios (capacidade, altura, níveis mínimo/máximo) com nível, volume e situação atuais |
| `readings` | Ingestão única de leituras e consultas de séries temporais (`time_bucket`) |
| `alerts` | Regras (>, <, =, sem dados), ocorrências com reconhecimento e resolução automática, notificações |
| `insights` | Painel geral, suspeita de vazamento, consumo fora do padrão, autonomia dos reservatórios |
| `reports` | Relatórios de consumo, níveis e alertas em JSON ou CSV (pronto para Excel) |
| `public-api` | API v1 para sistemas externos, com chaves e escopos |
| `outbound-webhooks` | Envia eventos (leituras, alertas, status) para URLs dos seus sistemas, assinados com HMAC |
| `realtime` | Socket.IO em `/realtime` com leituras, alertas e mudanças de status ao vivo |
| `health` | `GET /api/health` para Docker, balanceador e monitoramento |

## Painel web

O painel fica em `web/` (React + Vite + Tailwind) e é servido pela própria API na raiz (`http://localhost:3000`).
Escuro por padrão, pensado para ficar aberto 24h numa TV ou monitor da central.

| Tela | O que mostra |
| --- | --- |
| Condomínios | Unidades, responsáveis, consumo e rateio de qualquer período, alertas e histórico de envios de cada condomínio |
| Unidade | Leitura inicial, final e consumo no período escolhido, gráfico por dia, medidores e responsável |
| Visão geral | Dispositivos online, alertas abertos, consumo de hoje x ontem, reservatórios, mapa, leituras ao vivo |
| Mapa | Todos os dispositivos com cor por situação (normal, atenção, crítico/offline), agrupados por local |
| Medidores | Leitura atual, vazão/potência e consumo do dia; cadastro e vínculo com o dispositivo |
| Reservatórios | Nível, volume, tendência e em quanto tempo atinge o mínimo; cadastro |
| Dispositivos | Lista com filtros; página de cada um com métricas ao vivo, gráficos (6 h a 30 dias), leituras e alertas |
| Alertas | Abertos, reconhecidos e resolvidos; reconhecer/resolver; notificação do navegador |
| Insights | Suspeita de vazamento, consumo fora do padrão e autonomia dos reservatórios |
| Relatórios | Consumo, níveis e alertas por período, com gráfico, CSV (Excel) e impressão/PDF |
| Regras de alerta | Modelos prontos, condição, alcance, severidade, e-mails e webhooks |
| Integrações | Conexões GroupLink/TIM/Metam, URL de webhook, testar, sincronizar, importar planilha CSV |
| API e webhooks | Chaves de API com escopos, webhooks de saída e exemplos |
| Usuários | Perfis Leitura, Operador e Administrador; acesso à empresa inteira ou só a alguns condomínios; link para criar nova senha |
| Histórico de alterações | Quem criou, alterou, excluiu ou enviou o quê, com o antes e o depois; filtros e planilha |

**Primeiro acesso:** sem usuários cadastrados, o painel pede para criar o administrador. Também dá para criar
na inicialização com `ADMIN_EMAIL` e `ADMIN_PASSWORD`.

**Modo demonstração:** `npm --prefix web run build:demo` gera em `web/dist-demo` uma versão estática com dados
simulados (sem backend). Também funciona abrindo o painel com `?demo` na URL.

Desenvolvimento do painel com recarga automática (a API precisa estar rodando na porta 3000):

```bash
npm --prefix web install
npm run dev:web             # http://localhost:5173
```

## Stack

- **Node.js 22 + TypeScript + NestJS 12** (ESM)
- **PostgreSQL 16 + TimescaleDB**: leituras em hypertable com compressão após 7 dias e agregado contínuo por hora (`readings_hourly`). Sem TimescaleDB a migration cria equivalentes de `time_bucket()` e `last()`, então também roda em Postgres puro.
- **Socket.IO** para tempo real, **Swagger** em `/docs`
- **Vitest** para testes, GitHub Actions para CI

## Como rodar

### Em produção (DigitalOcean)

Passo a passo para colocar no ar com HTTPS, backups e atualização: [deploy/README.md](deploy/README.md).

### Com Docker (recomendado)

```bash
cp .env.example .env        # troque ADMIN_API_KEY e as credenciais
docker compose up -d --build
```

- API: http://localhost:3000/api
- Documentação interativa (Swagger): http://localhost:3000/docs

### Local

```bash
npm install
cp .env.example .env
docker compose up -d db     # ou um Postgres/TimescaleDB seu
npm run start:dev
```

As migrations rodam sozinhas na inicialização (`DB_RUN_MIGRATIONS=true`).

```bash
npm test         # testes unitários
npm run lint     # checagem de tipos
npm run build
npm run build:web   # build do painel (web/dist), servido pela API
```

## Autenticação

| Rotas | Cabeçalho | Para quem |
| --- | --- | --- |
| `/api/auth/*` | E-mail e senha | Login do painel (devolve um token de sessão) |
| `/api/admin/*` | `Authorization: Bearer <token>` ou `x-admin-key: <ADMIN_API_KEY>` | Painel e automações de gestão (a chave age na empresa da plataforma ou na indicada em `x-tenant`) |
| `/api/platform/*` | Administrador da empresa SigmaPi ou `x-admin-key` | Empresas clientes |
| `/api/public/branding` | Nenhum | Marca da empresa para a tela de login |
| `/api/v1/*` | `x-api-key: sk_sigmapi_...` | Seus outros sistemas |
| `/api/integrations/webhooks/:connectionId` | Token/assinatura do provedor | GroupLink, TIM, Metam... |

Perfis do painel: **Leitura** (vê tudo), **Operador** (também reconhece e resolve alertas) e **Administrador**
(cadastros, regras, integrações, chaves e usuários). A `x-admin-key` continua valendo como acesso total para automações.

Escopos das chaves: `devices:read`, `condominiums:read`, `readings:read`, `alerts:read`, `alerts:write`, `reports:read`, `realtime`.

## Passo a passo: conectar a GroupLink

A GroupLink (GL One Utilities) entrega os dados de duas formas, e o SigmaPi aceita as duas na mesma conexão:

- **Batch (arquivos):** a GroupLink grava arquivos `.csv` ou `.parquet` periodicamente num bucket **seu**
  (AWS S3, Azure Blob ou Google Cloud Storage). O SigmaPi lê os arquivos novos a cada 5 minutos
  (`BATCH_SYNC_CRON`). [Documentação da GroupLink](https://docs.grouplinkone.com/br/documents/batch-integration-create).
- **MQTT:** o SigmaPi assina o broker e recebe as mensagens no momento em que chegam.

> As credenciais (chaves do bucket, usuário do MQTT) vão no campo `credentials` da conexão, que fica
> só no banco e nunca é devolvido pela API. **Nunca coloque credenciais no repositório.**
> O login do dashboard da GroupLink não é usado pelo SigmaPi.

### 1. Criar o bucket e a credencial

Siga [Configurando o canal de entrega](https://docs.grouplinkone.com/br/documents/setting-up-your-delivery-channel)
para criar o bucket e o usuário que a GroupLink usa para **gravar**. Para o SigmaPi **ler**, crie uma segunda
credencial só de leitura no mesmo bucket (S3: `s3:ListBucket` e `s3:GetObject`; Azure: *Storage Blob Data Reader*;
GCS: *Storage Object Viewer*).

### 2. Criar a integração Batch no dashboard da GroupLink

Em `utilities.grouplinkone.com/developer/batch/create`, escolha os relatórios **Leituras dos Dispositivos**
(os alarmes vêm junto) e **Inventário**, o formato (`.csv` ou `.parquet`), o destino e a frequência.

### 3. Criar a conexão no SigmaPi

AWS S3:

```bash
curl -X POST localhost:3000/api/admin/connections \
  -H 'x-admin-key: SUA_CHAVE' -H 'content-type: application/json' \
  -d '{
    "providerCode": "grouplink",
    "name": "GroupLink - Condomínios",
    "settings": { "batch": { "driver": "s3", "bucket": "meu-bucket", "prefix": "", "region": "sa-east-1" } },
    "credentials": { "accessKeyId": "...", "secretAccessKey": "..." }
  }'
```

| Destino | `settings.batch` | `credentials` |
| --- | --- | --- |
| AWS S3 (ou compatível) | `driver: "s3"`, `bucket`, `region`, `endpoint` (opcional), `prefix` | `accessKeyId`, `secretAccessKey` |
| DigitalOcean Spaces | `driver: "s3"`, `bucket`, `region: "us-east-1"`, `endpoint: "https://nyc3.digitaloceanspaces.com"`, `prefix` | `accessKeyId`, `secretAccessKey` (chave do Spaces) |
| Azure Blob | `driver: "azure"`, `accountUrl` (`https://<conta>.blob.core.windows.net`), `bucket` (= container), `prefix` | `tenantId`, `clientId`, `clientSecret` |
| Google Cloud Storage | `driver: "gcs"`, `bucket`, `prefix` | `projectId`, `credentialsJson` |
| Pasta local (testes) | `driver: "local"`, `path`, `prefix` | nenhuma |

Opções extras de `settings.batch`: `timezone` (fuso das datas dos arquivos, padrão `America/Sao_Paulo`),
`vertical` (`water_gas` ou `energy`) e `maxFilesPerRun` (padrão 50).

### 4. Acompanhar

- `POST /api/admin/connections/:id/batch/import`: importa agora, sem esperar o agendamento.
- `GET /api/admin/connections/:id/batch/files`: arquivos processados, tipo detectado, linhas, leituras e erros.
- `DELETE /api/admin/connections/:id/batch/files/:fileId`: reimporta um arquivo na próxima rodada.

Cada arquivo é importado uma única vez (controle por caminho + etag). O tipo do relatório é reconhecido pelas
colunas, então o nome do arquivo não importa:

| Relatório GroupLink | O que vira no SigmaPi |
| --- | --- |
| Leituras dos Dispositivos (`device_id`, `reading`, `reading_date`, `battery`...) | Leituras `volume` (m³) e `battery`, dispositivo tipo medidor |
| Alarmes (`alarm.<...>`, `alarm_code`, `alarm_criticality`) | Alertas com origem `provider`: Vazamento, Fluxo reverso, Fraude magnética... (LOW = info, MEDIUM = warning, HIGH = critical) |
| Inventário (`Device Id`, `Nome do dispositivo`, `Endereço`, `Latitude`...) | Nome, endereço, grupo, coordenadas, modelo e fator de pulso do dispositivo |
| Última Leitura dos Dispositivos (`read_at`, `last_reading`) | Última leitura e dados cadastrais |

Dispositivos com vários canais: o canal 1 é o próprio dispositivo e os demais viram `<device_id>:<canal>`.

### MQTT

```json
"settings": {
  "mqtt": {
    "url": "mqtts://BROKER:8883",
    "topics": ["TOPICO/#"],
    "deviceIdTopicLevel": 2,
    "fieldMap": { "deviceId": "device_id", "time": "reading_date" }
  }
},
"credentials": { "mqttUsername": "...", "mqttPassword": "..." }
```

As mensagens JSON passam pelo mesmo mapeamento de campos (`fieldMap` e `metricAliases`). Se o ID do
dispositivo vier no tópico (ex.: `grouplink/devices/<id>/data`), informe a posição em `deviceIdTopicLevel`.
O broker, os tópicos e o formato da mensagem são fornecidos pela GroupLink na liberação do MQTT;
`GET /api/admin/mqtt/status` mostra se a conexão está ativa.

**Autenticação por certificado (GroupLink).** A GroupLink autentica o MQTT por certificado: ela pede
um CSR e devolve o certificado assinado. A chave privada é gerada e fica só no servidor:

1. No console do Droplet: `sudo /opt/sigmapi/deploy/mqtt-certificado.sh pedido` e envie o CSR que
   aparece para suporte@grouplinkone.com.
2. Quando o certificado chegar: `sudo /opt/sigmapi/deploy/mqtt-certificado.sh certificado` e cole-o.
   Se mandarem também a CA do broker: `... mqtt-certificado.sh ca`.
3. No painel, em Integrações, ligue o MQTT na conexão da GroupLink e clique em "Usar o broker da GroupLink"
   (`mqtts://mqtt.grouplinknetwork.com:8883`). O tópico é o que a GroupLink informar (ex.: `message/v2/suaconta`).
   Com "ID do cliente" preenchido, a sessão fica persistente e o broker guarda as mensagens (QoS 1)
   enquanto o SigmaPi atualiza.

Cada mensagem é um dispositivo (`device_id`) com a lista `channels`; a leitura de cada canal
(`last_reading`, `read_at`, `unit`) vira `volume` no mesmo dispositivo dos arquivos Batch
(canal extra = `<device_id>:<canal>`). Os alertas ativos do canal ficam nos dados do dispositivo.

Os arquivos ficam em `/opt/sigmapi/mqtt` (montada só leitura no container em `MQTT_CERTS_DIR`) com os
nomes `<provedor>.key`, `<provedor>.crt` e `<provedor>-ca.crt`; para outros nomes use
`settings.mqtt.tlsFiles`. Eles têm prioridade sobre `mqttKey`/`mqttCert`/`mqttCa` em `credentials`.

## Passo a passo: conectar a TIM (SPC Manager)

A TIM entrega os dados pela plataforma **SPC Manager** (Nouvenn), de duas formas, e o SigmaPi usa as duas
na mesma conexão. Não existe ambiente de homologação: os dados são de produção, então o SigmaPi só consulta.

- **API REST** (`https://spc-api.nouvenn.com/external-integration/api/v1`, chave no cabeçalho `X-Api-Key`).
  Rotas POST com o corpo `{ "Parametro": { "DataMedicao": "AAAA-MM-DD", "CodInstalacao": "..." } }`:
  `measurement-detail` (leituras do dia, de hora em hora), `alarms` (LimiteConsumo e FluxoReverso) e
  `measurement` (leitura consolidada, usada no teste de conexão). Saúde: `GET /external-integration/health/live`.
- **MQTT** (tempo real): broker `spc-api.nouvenn.com:8883` com TLS, tópico `spc/integration/custom/consumption`,
  uma mensagem por leitura nova de cada dispositivo. O clientId é o próprio usuário MQTT.

| Na SPC Manager | No SigmaPi |
|---|---|
| Unidade consumidora (`CodInstalacao` / `unidade_consumidora`) | Dispositivo do tipo medidor (nome = `NomeInstalacao`; séries do dispositivo e do medidor em `metadata`) |
| `LeituraMecanico` / `totalizador` | Leitura `volume` (m³) ou `energy` (kWh, pela `Unidade`). Dias sem telemetria ("0") são ignorados |
| `bateria` (MQTT) | Leitura `battery` (%) |
| `MAX_CONSUMPTION_DAILY` / `MAX_CONSUMPTION_MONTHLY` | Alertas `consumption_over_limit` / `consumption_over_limit_monthly` (padrão: Atenção) |
| `REVERSE_FLOW` | Alerta `reverse_flow` (padrão: Crítico) |
| Health check (serviço e dependências) | Quadro "Serviço do provedor" no card da conexão; HTTP 503 = fora do ar |

A SPC Manager não define criticidade: ela é escolhida no SigmaPi, na conexão (Integrações → editar →
"Criticidade dos alarmes"). Um alarme vira alerta uma vez só: se for encerrado, não reabre na próxima coleta.
O que a chave enxerga (cliente, planta, bloco ou instalação) é o escopo escolhido ao criá-la na SPC Manager; no
SigmaPi dá para restringir ainda mais por unidade consumidora.

1. Na SPC Manager, em Administração → Integrações, crie a chave de API (e, para tempo real, a integração MQTT
   na aba Integração customizada; cada cliente só pode ter uma).
2. No SigmaPi, Integrações → Nova conexão → **TIM · SPC Manager** → cole a chave e, se for usar MQTT, ligue
   "Tempo real" e cole usuário e senha.
3. Clique em **Testar conexão** e depois em **Sincronizar agora**.

Cuidados com o limite da API: uma chamada por vez, 1 s entre elas, no máximo 40 por coleta, intervalo mínimo
entre coletas (padrão 15 min; com MQTT ligado, 60 min basta). Se a API responder 429/503 a coleta espera
(`Retry-After`), e após erros seguidos a espera dobra (até 6 h). Na primeira coleta são buscados ontem e hoje;
depois de uma parada, no máximo 7 dias. Com MQTT, use uma réplica só do SigmaPi: o broker aceita uma conexão por clientId.

Os caminhos, o corpo da consulta e os nomes dos campos ficam em `src/modules/providers/adapters/tim/spc-settings.ts`
e podem ser trocados por conexão, sem novo deploy, em "Ajustes avançados do formato da API".

## Ligar qualquer marca sem programar (conector configurável)

Em Integrações → Nova conexão → **Outra marca ou sistema**. A pessoa escolhe como os dados chegam, mostra um
exemplo e diz o que é cada campo; a tela sugere o mapeamento e mostra a prévia antes de salvar.

| Origem | O que aceita |
| --- | --- |
| API do fornecedor | JSON ou CSV, GET ou POST; sem autenticação, token, chave em cabeçalho ou no endereço, Basic, login com token e OAuth 2 (client credentials); páginas por número, deslocamento, cursor ou endereço; consulta de um medidor por vez |
| Webhook | JSON; segredo em cabeçalho ou no endereço, ou assinatura HMAC-SHA256 |
| MQTT | JSON, CSV ou valor solto; usuário e senha ou certificado em `credentials` |
| Arquivos | CSV ou Parquet em S3 (ou compatível), Azure Blob ou Google Cloud Storage |
| Planilha | Excel (.xlsx) ou CSV de qualquer modelo, com escolha da linha de cabeçalho |

- Pontos de partida: formato próprio do SigmaPi, ChirpStack v4 e The Things Stack v3 (pela documentação pública, sem
  teste com equipamento real).
- Caminhos dos campos: `a.b.0.c`; `*` percorre uma lista; `$pai.` sobe um nível; `$chave` é o nome do item;
  `$topico.N` é a parte N do tópico; `$dispositivo` é o medidor consultado; `=texto` é um valor fixo.
- A leitura precisa ser a **acumulada**. Fontes que só mandam o consumo do intervalo, XML/SOAP e FTP não são aceitos.
- Webhook e MQTT guardam em memória a última mensagem, para mapear a partir do dado real.
- Endereços da rede interna são recusados (`ALLOW_PRIVATE_PROVIDER_HOSTS=true` libera, só para instalação própria
  em que o equipamento fica na mesma rede; não use no servidor compartilhado entre empresas).
- Rotas: `/api/admin/connectors/templates`, `/sample`, `/preview`, `/:id/last-message` e `/:id/rows`. Código em
  `src/modules/providers/adapters/generic/`.

## Como adicionar um novo provedor

Só é preciso quando o conector configurável não atende.


1. Crie `src/modules/providers/adapters/<nome>.adapter.ts` estendendo `HttpProviderAdapter`
   (ou implementando `ProviderAdapter` do zero, para MQTT, FTP, SOAP etc.).
2. Registre a classe em `ADAPTERS` dentro de `providers.module.ts`.
3. Pronto: ele aparece em `GET /api/admin/providers` e já usa ingestão, alertas, relatórios e API.

## Metam (reservatórios e cisternas)

Conector em `src/modules/providers/adapters/metam.adapter.ts` (+ `metam/`), feito pela documentação Swagger da Metam
(`https://backend.metam.com.br/api/docs`). Só consulta, por polling (padrão a cada 5 min):

1. Login com **e-mail e senha de um usuário da plataforma Metam** (`POST /api/auth/login`, JWT Bearer). O token fica em
   memória e é renovado sozinho; um 401 faz novo login. Credenciais só na tela de Integrações, nunca no repositório.
2. `GET /api/last-report/`: todos os locais de instalação com o último envio. Cada local vira um dispositivo `loc-<id>`.
3. `GET /api/last-report/{id}`: só dos locais com envio novo desde a última coleta. Cada entrada vira um dispositivo:
   analógica `loc-<id>-ai-<entrada>` (nível em %, cm, m ou mca vira `level_percent`/`level_cm`, tipo reservatório,
   pronto para ligar a um reservatório; pressão, temperatura e vazão também) e digital `loc-<id>-di-<entrada>`
   (com unidade de volume, o contador de pulsos vira `volume` em m³; o estado liga/desliga vira `status` 1/0).
4. `GET /api/location/received-alerts`: alertas da Metam viram alarmes do provedor no local.

O servidor da Metam limita as requisições (15 por janela): há espera de 4 s entre chamadas e no máximo 30 por coleta.
As datas do último envio vêm como "16/12/2026 00:42:14" no horário local da revenda: o fuso é lido uma vez por login em
`/api/settings/resale-timezone` (America/Sao_Paulo). O detalhe traz só os ~5 últimos envios
(cerca de 20 min, um a cada 5 min), por isso a coleta padrão é a cada 5 min. Unidades e severidades ficam em
`metam/metam-settings.ts` e podem ser trocadas por conexão em `settings`. Validado com dados reais em 16/12/2026
(sensores de nível em mca). Ainda sem exemplo real de entrada digital (hidrômetro por pulsos).

## Métricas normalizadas

Todos os provedores são convertidos para os mesmos nomes, por isso alertas e relatórios funcionam para qualquer um:
`volume` (m³ acumulado), `flow`, `energy`, `power`, `level_cm`, `level_percent`, `pressure`, `temperature`, `battery`, `signal`.

## Condomínios, unidades e avisos

**Cadastro.** Cada condomínio tem unidades (bloco + número, código no seu sistema, responsável, e-mail) e
responsáveis (síndico, administradora, zelador...). Os medidores são vinculados às unidades. O botão
"Montar a partir dos medidores" (`POST /api/admin/condominiums/import-from-meters`) cria condomínios pelo
grupo do medidor e unidades pela unidade consumidora (ex.: "Bloco A - Apto 101").

**Consumo de qualquer período.**
- `GET /api/admin/units/:id/consumption?from=&to=`: leitura inicial (última até o início), leitura final
  (última até o fim), consumo com o multiplicador do medidor e série por hora/dia/semana.
- `GET /api/admin/condominiums/:id/consumption?from=&to=&format=csv`: uma linha por medidor de cada unidade,
  com % do total (base para o rateio). O medidor geral aparece à parte (`mainTotals`, `medidor_geral`) e não entra na soma nem no %. Sem datas, usa o ciclo atual a partir do **dia de corte** do condomínio.
- Situação de cada linha: `ok`, `parcial` (medidor começou depois do início), `sem_leituras` e `virada`
  (leitura final menor que a inicial: conferir antes do rateio).

**Quem recebe o quê.**

| Para quem | Como | O quê |
| --- | --- | --- |
| Unidades | Webhook para o seu sistema (padrão), e-mail direto do SigmaPi ou desligado, por condomínio | Alertas e suspeita de vazamento do medidor da unidade |
| Síndico, administradora e outros responsáveis | E-mail (SMTP) | Alertas na hora, resumo diário, relatório de consumo do período com CSV |
| Seu sistema | Webhooks | Os mesmos eventos, com condomínio, unidade, código no seu sistema e contatos |

Os alertas enviados por webhook levam `data.context` com `condominium`, `unit` (incluindo `externalCode`,
`responsibleName` e `email`), `meter` e `contacts`, para o seu sistema decidir quem avisar e guardar o registro.
Eventos novos: `condominium.digest` (resumo diário), `insight.leak_suspected` (um por unidade, com a perda
estimada) `condominium.consumption_report` (linhas do período)
e `condominium.billing_closed` (ciclo da cobrança fechado, com o valor de cada unidade).

**De onde sai o e-mail.** Cada empresa escolhe em *E-mail de envio* (`src/modules/mail`):

| Opção | Como funciona |
| --- | --- |
| E-mail do SigmaPi (padrão) | Endereço da plataforma, com o nome da empresa; as respostas vão para o suporte dela |
| Endereço do próprio domínio | Autorizado por registros no DNS, sem senha. Usa o serviço de envio (Resend) da plataforma |
| Servidor próprio (SMTP) | Portas 465, 587, 2465, 2525 e 2587, com TLS. Só entra em uso depois de conectar e entrar com a senha |

Todo envio passa pelo `MailerService`, que segue a escolha da empresa da operação atual. As senhas ficam cifradas
(AES-256-GCM) com `SECRETS_KEY` ou, na falta dela, `JWT_SECRET`; se a chave mudar, precisam ser informadas de novo.
Rotas (administrador): `GET/PUT /api/admin/mail`, `PUT/DELETE /api/admin/mail/domain`, `POST /api/admin/mail/domain/check`.

Variáveis: `DIGEST_CRON` (padrão `0 7 * * *`, no fuso `APP_TIMEZONE`; `off` desliga) e, para instalar sem o Resend,
`SMTP_URL` e `ALERT_EMAIL_FROM`. Sem nada configurado, os webhooks continuam funcionando e os e-mails ficam no
histórico como "não enviado".

| Rota | Descrição |
| --- | --- |
| `GET /api/admin/notifications/status` | Se o e-mail está configurado e o horário do resumo |
| `POST /api/admin/notifications/test-email` | `{ "to": "..." }` envia um e-mail de teste |
| `GET /api/admin/condominiums/:id/digest` | Prévia do resumo diário (mesmo conteúdo do e-mail e do webhook) |
| `POST /api/admin/condominiums/:id/digest/send` | Envia o resumo agora |
| `POST /api/admin/condominiums/:id/consumption/send` | `{ from, to }` envia o relatório do período com CSV |
| `GET /api/admin/condominiums/:id/notifications` | Histórico de e-mails e webhooks do condomínio |

**Padrões e ajustes por condomínio e por medidor.** O que não for ajustado segue o padrão.
- Regras de alerta: padrão (todos os dispositivos ou todos de um tipo), só de um condomínio (`condominiumId`)
  ou de um dispositivo. Regras de consumo, conferidas a cada 5 minutos: `consumption_today` (consumo de cada
  medidor desde a meia-noite) e `condo_consumption_today` (soma das unidades, sem o medidor geral; o alerta não tem dispositivo e
  traz `condominiumId`). `GET /api/admin/condominiums/:id/alert-rules` devolve as específicas e as padrão.
- `settings` do condomínio: seções do resumo diário (`digest.consumption|leaks|anomalies|reservoirs|alerts`),
  `leakMinLitersPerHour` (padrão 1), `anomalyHighPercent` (50) e `anomalyLowPercent` (30).
- `settings` do medidor: `ignoreLeak` e `ignoreAnomaly` (ex.: piscina, irrigação).
- No painel: aba "Alertas e resumo" do condomínio.

**Acesso do síndico.** Um usuário com `condominiumId` só vê o próprio condomínio (unidades, consumo,
alertas e envios) e só recebe em tempo real os dispositivos dele; as demais rotas respondem 403.

## Cobrança individual

Aba **Cobrança** de cada condomínio (`src/modules/billing`). Água, gás e energia têm regras separadas.

1. **Regras:** modalidade (m³ médio, tabela da concessionária ou tarifa própria), destino da diferença entre a conta e
   as unidades (condomínio, partes iguais, consumo, consumo acima do mínimo ou fração ideal), taxa, arredondamento e
   conversão (ex.: gás em m³ cobrado em kg). No m³ médio, a conta é dividida pelo consumo da conta ou pela soma das unidades.
2. **Tarifas:** faixas com data de início. Um reajuste é uma tabela nova; ciclos anteriores continuam com a antiga.
3. **Fechamento:** com a conta da concessionária, o sistema calcula cada unidade pelas leituras do período. Medidor sem
   leitura válida impede fechar até alguém autorizar a média ou informar o consumo, com motivo. O que foi cobrado pela
   média é compensado quando a leitura volta. Troca de medidor já entra somada.
4. **Fechado, trava.** Reabrir pede motivo e fica no registro; ciclos posteriores precisam ser reabertos antes.
5. **Arquivos:** planilha Excel, filipeta em PDF (1, 2 ou 3 por folha) e arquivo da administradora, com a marca do
   condomínio ou da empresa. Textos e formato em "Filipeta e arquivos". O arquivo da administradora sai em Excel, CSV, TXT
   ou posição fixa; o formato é copiado do arquivo-modelo que o sistema dela gera (nomes, ordem, separador, codificação),
   escolhido entre os já usados na empresa ou montado à mão. Formatos prontos ficam em `web/src/lib/exportFormat.ts` e só
   entram com fonte pública.
6. **E-mail:** cada unidade recebe a sua filipeta e a tela mostra enviado, falhou ou sem e-mail. Depende de `SMTP_URL`.

Para outros sistemas: `GET /api/v1/billing/cycles`, `/billing/cycles/:id`, `/billing/cycles/:id/administradora` e
`/billing/cycles/:id/units/:lineId/filipeta.pdf`
(escopo `reports:read`, só ciclos fechados) e o webhook `condominium.billing_closed`.

## Área do morador

Cada morador acompanha pelo celular, em `/morador`, a própria unidade: consumo do ciclo, previsão do valor, meta, contas fechadas com o demonstrativo em PDF, leituras com foto e avisos de vazamento ou consumo alto. A tela usa a marca do condomínio (ou a da empresa, quando ele não tem marca própria) e pode ser instalada como aplicativo.

- **Convite**: aba **Moradores** do condomínio, por unidade ou para todas de uma vez. O link vai por e-mail ou é copiado, vale por tempo limitado e só funciona uma vez. O morador cria a senha ao abrir.
- **Período**: o acesso é por período de moradia (`unit_residents`), não pela unidade. Toda consulta é cortada entre a entrada e a saída: quem se muda continua vendo só o que é do tempo dele, e quem entra não vê nada de antes. Conta fechada é de quem morava na unidade no fim do ciclo, e o gráfico do demonstrativo não traz ciclos de outro morador.
- **Mais de um papel**: o síndico que mora no prédio usa a mesma conta e entra pela opção **Minha unidade**. Moradores não contam no limite de usuários da empresa.
- **Previsão**: ritmo do ciclo misturado com a média dos anteriores. O valor vem das regras da cobrança individual (tarifa vigente ou preço do último fechamento, mais taxa e rateio) ou, sem cobrança configurada, da tarifa nos ajustes do condomínio. Sem nenhuma das duas, aparece só o volume.
- **Meta**: conferida todo dia às 9h. Avisa quando a previsão passa da meta e quando o consumo passa, uma vez de cada por ciclo, no celular ou, sem aparelho ligado, por e-mail.

Código em `src/modules/residents` e `web/src/pages/resident`. Teste de ponta a ponta: `scripts/smoke-morador.mjs`.

## Leitura em campo

Para medidores sem telemetria (e para conferir o visor dos que têm).

- **Leiturista:** crie um usuário com o perfil *Leiturista*. Ele entra no mesmo endereço pelo celular e só vê a
  tela `/leitura`, com a marca do condomínio. Operadores e administradores também podem usá-la.
- **Sem internet:** abrir o condomínio uma vez com sinal guarda unidades e leituras anteriores no celular. As
  leituras e fotos ficam no aparelho até o servidor confirmar; reenvios não duplicam (o `id` nasce no celular).
- **Trava:** leitura menor que a anterior, ou consumo muito acima do normal do medidor, precisa ser digitada
  duas vezes, com foto, e vai para conferência. O servidor confere de novo (`src/modules/field/check-reading.ts`,
  igual a `web/src/lib/checkReading.ts`).
- **Conferência:** em *Leituras em campo* (`/leituras`) o operador vê a foto, corrige, aceita ou descarta. Só as
  aceitas entram no consumo.
- **Medidor com telemetria:** a leitura do visor fica só como conferência, sem misturar com o totalizador da integração.
- **Autoleitura:** em *Leituras em campo › Pedir aos moradores* o gestor abre um período e manda a cada unidade o
  link dela (WhatsApp, copiar ou lista em CSV). O morador fotografa o medidor em `/autoleitura/<link>`, sem senha e com
  a marca do condomínio. O link é o mesmo todo mês, só recebe leitura dentro do prazo e pode ser trocado por unidade.
  Medidor com telemetria e medidor geral ficam de fora.
- Fotos ficam no banco (`field_photos`), com cerca de 150 KB cada.
- **IA (opcional):** com `ANTHROPIC_API_KEY` no servidor, a plataforma libera uma cota de fotos por mês em
  *Plataforma › Empresas* e a empresa liga em *Leituras em campo › Ajustes*. O Claude lê a foto sem saber o valor
  digitado; se não bater ou a foto estiver ruim, a leitura vai para conferência. Se a IA falhar, valem só as regras
  acima. Vão para a Anthropic apenas a foto, o tipo do medidor e a unidade de medida. `FIELD_AI_MODEL` troca o
  modelo (padrão `claude-opus-5-6`, que exige retenção de dados de 30 dias na conta da Anthropic).

## Alertas

Exemplo: avisar quando qualquer reservatório ficar abaixo de 20%:

```json
POST /api/admin/alert-rules
{ "name": "Reservatório baixo", "deviceKind": "reservoir", "metric": "level_percent",
  "condition": "lt", "threshold": 20, "severity": "critical",
  "notify": { "webhookUrls": ["https://meusistema/alertas"], "emails": ["operacao@empresa.com"] } }
```

Condição `no_data` com `threshold` em segundos detecta dispositivos que pararam de comunicar.
Dispositivos sem leitura há mais de 30 minutos passam a `offline`.

### Consumo fora do padrão (padrão aprendido por dispositivo)

Cada medidor e cada caixa d'água aprende o próprio comportamento (`src/modules/patterns`):
consumo de cada hora do dia, separado em dias úteis e fim de semana, acumulado do dia até cada hora,
consumo do dia, piso da madrugada e, nas caixas, o nível habitual de cada hora. Na caixa, o consumo é a
saída de água estimada pela queda do nível (o enchimento pela bomba não conta).

- **Mínimo para desenhar o padrão:** 14 dias válidos, cada um com pelo menos 20 horas medidas
  (dias com falha de comunicação não contam). Antes disso o dispositivo fica "aprendendo" e não gera alerta.
- **Adaptação:** histórico dos últimos 56 dias, com os dias recentes pesando mais (meia-vida de 14 dias).
  Se em 5 dos últimos 7 dias o consumo ficar fora do padrão no mesmo sentido (morador novo, reforma,
  imóvel vazio), o padrão recomeça a partir da mudança e volta a alertar com 7 dias no novo patamar.
- **Quando avisa** (avaliado a cada hora, aos 7 minutos): hora bem acima do normal daquele horário,
  acumulado do dia acima ou abaixo do habitual, consumo contínuo de madrugada acima do piso habitual
  (vazamento), horas seguidas sem consumo em horários que sempre têm consumo e, nas caixas, nível
  abaixo do habitual para o horário.
- **Regra:** métrica `pattern_score`, condição `gte`, limite = sensibilidade (1,5 alta, 2 normal, 3 baixa).
  Toda empresa já começa com a regra "Consumo fora do padrão do dispositivo" (sensibilidade normal).
  Medidores com `settings.ignoreAnomaly` ficam de fora.
- Reaprende todo dia às 03h30 (e na primeira subida do servidor). `POST /api/admin/patterns/learn`
  reaprende na hora; `GET /api/admin/patterns/devices/:deviceId` e `GET /api/v1/devices/:id/pattern`
  devolvem o padrão e a avaliação mais recente.

## Insights

| Rota | Descrição |
| --- | --- |
| `GET /api/admin/insights/overview` | Frota online/offline, alertas abertos, leituras na última hora, consumo de hoje x ontem |
| `GET /api/admin/insights/leaks` | Medidores com consumo contínuo de madrugada (02h–05h) nas últimas 3 noites |
| `GET /api/admin/insights/consumption-anomalies` | Consumo de hoje comparado à média das últimas 4 semanas no mesmo dia |
| `GET /api/admin/insights/reservoir-forecast` | Tendência do nível e previsão de horas até o mínimo e até esvaziar |

## Relatórios

`GET /api/admin/reports/{consumption|reservoirs|alerts}?from=&to=&bucket=1 day&group=&format=csv`

Os dias são agrupados no fuso `APP_TIMEZONE` (padrão `America/Sao_Paulo`).

## API para os seus sistemas

- **Consulta (pull):** `GET /api/v1/devices`, `/meters`, `/reservoirs`, `/devices/:id/readings`, `/alerts`,
  `/reports/*`, `/insights/*`. Documentação completa em `/docs`.
- **Condomínios e unidades** (escopo `condominiums:read`, que inclui contato dos responsáveis):
  `GET /api/v1/condominiums`, `/condominiums/:id`, `/condominiums/:id/units`, `/condominiums/:id/reservoirs`,
  `/condominiums/:id/branding` e `/units/:id`. Condomínios e unidades aceitam `?externalCode=` (código do seu sistema).
- **Consumo por unidade** (escopos `condominiums:read` e `reports:read`): `/condominiums/:id/consumption` (JSON ou
  `format=csv`) e `/units/:id/consumption`, com `from` e `to` como `AAAA-MM-DD` (dias inteiros, em Brasília) ou ISO 8601.
  Sem período, vale o ciclo atual. Trocas de medidor vêm em `trocas` e já entram somadas no consumo.
- **Eventos (push):** cadastre em `POST /api/admin/webhooks` a URL e os eventos
  (`readings.ingested`, `alert.opened`, `alert.updated`, `device.status_changed`, `condominium.digest`,
  `insight.leak_suspected`, `condominium.consumption_report`, `condominium.billing_closed`).
  Cada envio leva `X-SigmaPi-Signature: sha256=<HMAC do corpo com o secret>`, com até 3 novas tentativas.
- **Tempo real:** `io('https://SEU_HOST/realtime', { auth: { apiKey } })` com escopo `realtime`.
  Eventos: `reading`, `alert`, `device.status`. Para filtrar: `socket.emit('subscribe', { deviceIds: [...] })`.

## Várias empresas (white-label)

O SigmaPi pode ser vendido para outras empresas. Cada empresa cliente tem seus próprios usuários,
condomínios, medidores, integrações, chaves de API, webhooks e marca, e **os dados não se misturam**.

- **Isolamento no banco:** as tabelas de dados têm a coluna `tenant_id` e row-level security do Postgres.
  A API usa o papel `sigmapi_tenant` (criado pela migration) e informa a empresa de cada operação
  (`app.tenant_id`), então nem uma consulta escrita à mão enxerga outra empresa. A empresa vem do
  usuário logado, da chave de API ou da URL do webhook de entrada (que identifica a conexão).
- **Rotinas em segundo plano** (coleta, alertas, resumo diário) rodam empresa por empresa.
- **Marca:** em *Empresa e marca* cada empresa define nome exibido, logo, cor principal, remetente e
  e-mail de suporte. O painel, a tela de login e os e-mails saem com a marca dela, com um
  "powered by SigmaPi" discreto. Link de login com a marca: `https://seu-servidor/?empresa=<identificador>`;
  um domínio próprio (ex.: `painel.empresa.com.br`) apontado para o servidor também funciona, depois de
  cadastrado na empresa.
- **Plataforma:** os administradores da empresa SigmaPi veem *Empresas clientes*, onde criam empresas
  (com o primeiro administrador), definem limites do plano (medidores, condomínios, usuários),
  suspendem o acesso e acompanham o uso. O botão **Entrar** abre o painel da empresa para dar suporte
  (cabeçalho `x-tenant`). Automação: `POST /api/platform/tenants` com `x-admin-key`.
- O e-mail de login é único no sistema todo: é ele que diz a qual empresa o usuário pertence.
- `./scripts/smoke-tenants.sh` (roda no CI) confere o isolamento de ponta a ponta.

## Acessos, senha e registro de alterações

- **Perfil e alcance são separados.** O perfil diz o que a pessoa pode fazer; o alcance (`access_scope`), onde:
  `company` (empresa inteira), `condominiums` (os de `user_access`: um para o síndico, vários para a
  administradora) ou `unit` (reservado para a área do morador). Quem é restrito só entra em rotas marcadas com
  `@CondoScoped()` ou `@UnitScoped()`, e o handler confere o recurso com as funções de `src/modules/auth/access.ts`.
- **Senha esquecida:** link de uso único por e-mail (1 hora), com a marca da empresa. Sem `SMTP_URL`, o administrador
  gera o link em *Usuários* (24 horas). O endereço do link vem de `PANEL_URL` (ou `SIGMAPI_PANEL_URL`/`SIGMAPI_DOMAIN`)
  ou do domínio próprio da empresa, quando a pessoa está nele. Redefinir a senha encerra as sessões abertas.
- **Registro de alterações** (`GET /api/admin/audit`): gatilhos no banco gravam o antes e o depois de cada cadastro
  quando a operação tem autor; rotinas automáticas não entram. Senhas e credenciais aparecem só como "alterada".
  Tabela nova de cadastro: chame `SELECT audit_attach('tabela', 'entidade', ARRAY['colunas ignoradas'])` na migration.
  Ação que não é cadastro (enviar, comandar): `@Audit('Descrição', { entity })` no handler.
- `scripts/smoke-access.mjs` (roda no CI) confere tudo isso de ponta a ponta, inclusive o e-mail.

## Painel no celular e avisos com ele fechado

- **Instalar:** o painel vira um aplicativo com nome, ícone e cor da empresa (ou do condomínio, para o
  síndico). Android e computador: botão *Instalar* em *Minha conta*. iPhone: Safari, Compartilhar,
  *Adicionar à Tela de Início* (só assim o iPhone aceita avisos).
- **Ligar:** cada usuário liga em *Minha conta > Avisos no celular*, em até 10 aparelhos, e escolhe a
  severidade e o assunto. Síndico e administradora só recebem alertas dos próprios condomínios. Mais
  de 3 alertas na mesma leva viram um aviso só. Sair da conta desliga o aparelho; sessão vencida não.
- **Ícone:** *Empresa e marca > Ícone do aplicativo*; sem ele, o servidor monta um com o logo ou a inicial.
- **Servidor:** exige HTTPS. As chaves (VAPID) são criadas sozinhas e ficam em `system_secrets`; não as
  apague, porque todos os aparelhos teriam que ligar de novo. O servidor precisa alcançar os serviços
  de push do Google, Apple, Mozilla e Microsoft. Cada envio fica no histórico de avisos (canal Celular).
- **Código:** `src/modules/mobile` e `web/public/sw.js`, o único service worker do painel.

## Operação 24/7

- `restart: unless-stopped` e healthcheck no Docker.
- Várias réplicas da API podem rodar juntas: as tarefas agendadas (coleta e verificação de "sem dados")
  usam advisory lock do Postgres, então só uma instância executa cada rodada.
- Leituras repetidas são ignoradas (chave `time + device + metric`), então reenvios dos provedores não duplicam dados.
- A mesma leitura que chega por MQTT e por Batch com o horário um pouco diferente (mesmo valor, mesma hora, menos de
  1 minuto) é gravada uma vez só (`src/modules/readings/dedupe.ts`; totalizador e bateria).
- GroupLink com MQTT e Batch ligados: o arquivo de hora em hora é o histórico oficial e o MQTT serve para alarme e tempo real.
  A leitura do arquivo que o MQTT já tinha trazido não se repete, passa a valer como do arquivo.
- A falha de um provedor não afeta os outros; o erro fica em `lastError` da conexão.

### Espaço e prazo das leituras

- As leituras são compactadas com 3 dias (cerca de 18 vezes menores) e o resumo por hora (`readings_hourly`), com 7. Nada é apagado.
- **Plataforma › Armazenamento** mostra o espaço usado e o prazo de cada integração. A limpeza nasce **desligada**
  e só a administração da plataforma liga, com prazo mínimo de 30 dias. A GroupLink já vem ligada com 30 dias (conexões existentes em 22/12/2026).
- Ligada, roda às 4h30, depois da cópia de segurança das 3h. O que passou do prazo não some: na própria tabela `readings` fica
  a última leitura de cada hora do totalizador (e a da hora exata), um nível a cada 15 minutos e uma bateria e um sinal por dia,
  sem a mensagem original do provedor. O padrão de consumo (56 dias) usa justamente a última leitura de cada hora, então aprende
  os mesmos números com o resumo.
- Nunca saem: leituras à mão e em campo, as do arquivo da GroupLink, a primeira de cada dispositivo, as da hora de uma troca de medidor, o que chegou há
  menos de 7 dias e as métricas que não estão em `KEEP_EVERY` (`src/modules/storage/thinning.ts`), como o estado dos relés.

## Próximos passos sugeridos

- Cobrança automática por medidor e relatório de uso mensal por empresa
- Tela cheia para TV/videowall
- Envio real de e-mail/WhatsApp/SMS nos alertas
- Fila (Redis/BullMQ) para webhooks de saída e reprocessamento
- Validar com arquivos reais da GroupLink (relatórios de Energia e formato exato das mensagens MQTT)
