import { Logger, ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import type { NextFunction, Request, Response } from 'express';
import { existsSync } from 'fs';
import { join, resolve } from 'path';
import { AppModule } from './app.module.js';
import { runRequest } from './common/tenancy/tenant-context.js';
import { installTenantHook } from './common/tenancy/tenant-db.js';

async function bootstrap() {
  // Isolamento entre empresas: cada conexão do banco recebe a empresa da operação atual.
  installTenantHook();
  // rawBody: necessário para validar assinaturas HMAC de webhooks dos provedores.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  // Toda requisição começa sem empresa (não enxerga dados) até o guard identificar quem chamou.
  app.use((_req: Request, _res: Response, next: NextFunction) => runRequest(next));
  // O padrão (100 KB) recusava logos e planilhas grandes de leituras.
  app.useBodyParser('json', { limit: '5mb' });
  app.setGlobalPrefix('api');
  app.enableCors();
  app.enableShutdownHooks();
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));

  const swagger = new DocumentBuilder()
    .setTitle('SigmaPi API')
    .setDescription(
      'Monitoramento em tempo real de medidores e reservatórios. ' +
        'Rotas /api/admin/* usam o cabeçalho x-admin-key; rotas /api/v1/* usam x-api-key.',
    )
    .setVersion('0.1.0')
    .addApiKey({ type: 'apiKey', in: 'header', name: 'x-admin-key' }, 'admin-key')
    .addApiKey({ type: 'apiKey', in: 'header', name: 'x-api-key' }, 'api-key')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, swagger));

  serveWebPanel(app, app.get(ConfigService).get<string>('webDist'));

  const port = app.get(ConfigService).get<number>('port') ?? 3000;
  await app.listen(port);
  Logger.log(`SigmaPi rodando em http://localhost:${port} (docs em /docs)`, 'Bootstrap');
}

/**
 * Serve o painel web (build do Vite em web/dist) na raiz, com fallback de SPA:
 * qualquer GET fora de /api, /docs e /socket.io devolve o index.html.
 */
function serveWebPanel(app: NestExpressApplication, configured?: string) {
  const dir = resolve(configured || join(process.cwd(), 'web', 'dist'));
  const index = join(dir, 'index.html');
  if (!existsSync(index)) {
    Logger.warn(`Painel web não encontrado em ${dir} (rode "npm run build:web")`, 'Bootstrap');
    return;
  }
  app.useStaticAssets(dir, {
    index: false,
    maxAge: '1h',
    // O service worker (sw.js e os arquivos que ele importa) precisa ser conferido a cada abertura.
    setHeaders: (res, path) => {
      if (/[\\/]sw[\w-]*\.js$/.test(path)) res.setHeader('Cache-Control', 'no-cache');
    },
  });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (req.method !== 'GET' || /^\/(api|docs|socket\.io|realtime)(\/|$)/.test(req.path)) return next();
    res.setHeader('Cache-Control', 'no-cache');
    res.sendFile(index);
  });
  Logger.log(`Painel web servido de ${dir}`, 'Bootstrap');
}

void bootstrap();
