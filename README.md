# SigmaPi

Plataforma de monitoramento em tempo real de **medidores** (água, energia, gás) e **reservatórios**,
integrando vários sistemas de telemetria (GroupLink primeiro, depois TIM, Metam e outros). Recebe leituras
24 horas por dia, gera **alertas**, **insights** e **relatórios**, e expõe uma **API** para os seus outros sistemas.

## Visão geral

```
 GroupLink ─┐  webhook (push)  ┌──────────────────────── SigmaPi ────────────────────────┐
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
| `providers` | Conexões com provedores, adaptadores plugáveis, coleta periódica (pull) e recebimento de webhooks (push) |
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
| Usuários | Perfis Leitura, Operador e Administrador |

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
| `/api/admin/*` | `Authorization: Bearer <token>` ou `x-admin-key: <ADMIN_API_KEY>` | Painel e automações de gestão |
| `/api/v1/*` | `x-api-key: sk_sigmapi_...` | Seus outros sistemas |
| `/api/integrations/webhooks/:connectionId` | Token/assinatura do provedor | GroupLink, TIM, Metam... |

Perfis do painel: **Leitura** (vê tudo), **Operador** (também reconhece e resolve alertas) e **Administrador**
(cadastros, regras, integrações, chaves e usuários). A `x-admin-key` continua valendo como acesso total para automações.

Escopos das chaves: `devices:read`, `readings:read`, `alerts:read`, `alerts:write`, `reports:read`, `realtime`.

## Passo a passo: conectar a GroupLink

1. Criar a conexão:
   ```bash
   curl -X POST localhost:3000/api/admin/connections \
     -H 'x-admin-key: SUA_CHAVE' -H 'content-type: application/json' \
     -d '{"providerCode":"grouplink","name":"GroupLink - Conta principal",
          "credentials":{"apiToken":"TOKEN_GROUPLINK","baseUrl":"https://..."},
          "webhookSecret":"um-segredo-forte"}'
   ```
2. **Push (webhook):** cadastrar na GroupLink a URL `https://SEU_HOST/api/integrations/webhooks/<id-da-conexão>`
   enviando o segredo no cabeçalho `x-grouplink-token`.
3. **Pull (API):** a coleta roda pelo cron `PROVIDER_SYNC_CRON`. Teste com
   `POST /api/admin/connections/:id/test` e force uma coleta com `POST /api/admin/connections/:id/sync`.
4. Os dispositivos aparecem sozinhos em `GET /api/admin/devices`. Cadastre os medidores e reservatórios
   ligando cada um ao seu dispositivo (`deviceId`).

> **Importante:** os caminhos da API e os nomes dos campos da GroupLink em
> `src/modules/providers/adapters/grouplink.adapter.ts` são um ponto de partida e precisam ser
> confirmados com a documentação da GroupLink (Dataoris). Tudo pode ser ajustado por conexão em
> `settings` (por exemplo `fieldMap`, `metricAliases`, `readingsPath`) sem alterar código.

## Como adicionar um novo provedor

1. Crie `src/modules/providers/adapters/<nome>.adapter.ts` estendendo `HttpProviderAdapter`
   (ou implementando `ProviderAdapter` do zero, para MQTT, FTP, SOAP etc.).
2. Registre a classe em `ADAPTERS` dentro de `providers.module.ts`.
3. Pronto: ele aparece em `GET /api/admin/providers` e já usa ingestão, alertas, relatórios e API.

TIM e Metam já têm o esqueleto pronto, aguardando a documentação das APIs.

## Métricas normalizadas

Todos os provedores são convertidos para os mesmos nomes, por isso alertas e relatórios funcionam para qualquer um:
`volume` (m³ acumulado), `flow`, `energy`, `power`, `level_cm`, `level_percent`, `pressure`, `temperature`, `battery`, `signal`.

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
- **Eventos (push):** cadastre em `POST /api/admin/webhooks` a URL e os eventos
  (`readings.ingested`, `alert.opened`, `alert.updated`, `device.status_changed`).
  Cada envio leva `X-SigmaPi-Signature: sha256=<HMAC do corpo com o secret>`, com até 3 novas tentativas.
- **Tempo real:** `io('https://SEU_HOST/realtime', { auth: { apiKey } })` com escopo `realtime`.
  Eventos: `reading`, `alert`, `device.status`. Para filtrar: `socket.emit('subscribe', { deviceIds: [...] })`.

## Operação 24/7

- `restart: unless-stopped` e healthcheck no Docker.
- Várias réplicas da API podem rodar juntas: as tarefas agendadas (coleta e verificação de "sem dados")
  usam advisory lock do Postgres, então só uma instância executa cada rodada.
- Leituras repetidas são ignoradas (chave `time + device + metric`), então reenvios dos provedores não duplicam dados.
- A falha de um provedor não afeta os outros; o erro fica em `lastError` da conexão.

## Próximos passos sugeridos

- Multiempresa (cada cliente vendo só os seus dispositivos)
- Tela cheia para TV/videowall e app mobile (PWA) com notificações push
- Envio real de e-mail/WhatsApp/SMS nos alertas
- Fila (Redis/BullMQ) para webhooks de saída e reprocessamento
- Confirmar o contrato da API da GroupLink e ajustar o adaptador
