import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { runAsSystem, setRequestTenant } from '../../common/tenancy/tenant-context.js';
import { DevicesService } from '../devices/devices.service.js';
import { IngestionService } from '../readings/ingestion.service.js';
import { InboxService } from './inbox.service.js';
import { ProviderAlarmsService } from './provider-alarms.service.js';
import { ProviderRegistry } from './provider-registry.service.js';
import { ProvidersService } from './providers.service.js';

type RawRequest = Request & { rawBody?: Buffer };

/**
 * Recebe dados enviados pelos provedores (push). Cada conexão tem sua URL:
 * POST /api/integrations/webhooks/:connectionId
 */
@ApiTags('Integrações: webhooks de entrada')
@Controller('integrations/webhooks')
export class ProviderWebhooksController {
  constructor(
    private readonly providers: ProvidersService,
    private readonly registry: ProviderRegistry,
    private readonly devices: DevicesService,
    private readonly ingestion: IngestionService,
    private readonly alarms: ProviderAlarmsService,
    private readonly inbox: InboxService,
  ) {}

  @Post(':connectionId')
  @HttpCode(202)
  async receive(
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Headers() headers: Record<string, string>,
    @Body() body: unknown,
    @Query() query: Record<string, unknown>,
    @Req() req: RawRequest,
  ) {
    // A URL identifica a conexão e, com ela, a empresa dona dos dados.
    const conn = await runAsSystem(() => this.providers.loadWithSecrets(connectionId));
    setRequestTenant(conn.tenantId);
    if (!conn.enabled) throw new UnauthorizedException('Conexão desabilitada');
    const adapter = this.registry.get(conn.providerCode);
    const ctx = this.providers.buildContext(conn);
    const request = { headers, body, rawBody: req.rawBody, query };
    if (!adapter.verifyWebhook(ctx, request)) throw new UnauthorizedException('Assinatura do webhook inválida');

    const { devices, readings, alarms, warnings } = adapter.parseWebhook(ctx, request);
    this.inbox.record(conn.id, { source: 'webhook', payload: body, readings: readings.length, warnings: warnings ?? [] });
    await this.devices.upsertFromProvider(conn.id, devices);
    const inserted = await this.ingestion.ingest(conn.id, readings);
    if (alarms?.length) await this.alarms.ingest(conn.id, alarms);
    // Conexão que só recebe: a chegada da mensagem é a "última coleta" mostrada no painel.
    if (adapter.shouldPull && !adapter.shouldPull(ctx)) await this.providers.markSync(conn.id, { lastSyncAt: new Date() });
    return { accepted: readings.length, inserted, ...(warnings?.length ? { warnings } : {}) };
  }
}
