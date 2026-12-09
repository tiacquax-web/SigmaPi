import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { runAsSystem, setRequestTenant } from '../../common/tenancy/tenant-context.js';
import { DevicesService } from '../devices/devices.service.js';
import { IngestionService } from '../readings/ingestion.service.js';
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
  ) {}

  @Post(':connectionId')
  @HttpCode(202)
  async receive(
    @Param('connectionId', ParseUUIDPipe) connectionId: string,
    @Headers() headers: Record<string, string>,
    @Body() body: unknown,
    @Req() req: RawRequest,
  ) {
    // A URL identifica a conexão e, com ela, a empresa dona dos dados.
    const conn = await runAsSystem(() => this.providers.loadWithSecrets(connectionId));
    setRequestTenant(conn.tenantId);
    if (!conn.enabled) throw new UnauthorizedException('Conexão desabilitada');
    const adapter = this.registry.get(conn.providerCode);
    const ctx = this.providers.buildContext(conn);
    const request = { headers, body, rawBody: req.rawBody };
    if (!adapter.verifyWebhook(ctx, request)) throw new UnauthorizedException('Assinatura do webhook inválida');

    const { devices, readings } = adapter.parseWebhook(ctx, request);
    await this.devices.upsertFromProvider(conn.id, devices);
    const inserted = await this.ingestion.ingest(conn.id, readings);
    return { accepted: readings.length, inserted };
  }
}
