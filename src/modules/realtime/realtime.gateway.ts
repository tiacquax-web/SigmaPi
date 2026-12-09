import { Logger } from '@nestjs/common';
import { OnEvent } from '@nestjs/event-emitter';
import {
  ConnectedSocket,
  MessageBody,
  OnGatewayConnection,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { ApiScope } from '../../common/enums.js';
import { AlertEvent, DeviceStatusEvent, Events, ReadingsIngestedEvent } from '../../common/events.js';
import { ApiKeysService } from '../api-keys/api-keys.service.js';
import { AuthService } from '../auth/auth.service.js';
import { CondominiumsService } from '../condominiums/condominiums.service.js';

/**
 * Tempo real via Socket.IO no namespace /realtime.
 * Conexão: io('https://host/realtime', { auth: { apiKey: 'sk_sigmapi_...' } })
 * ou, no painel web, { auth: { token: '<token de sessão>' } }.
 * Eventos emitidos: reading, alert, device.status. Por padrão o cliente recebe tudo;
 * envie "subscribe" com { deviceIds: [...] } para filtrar.
 */
@WebSocketGateway({ namespace: '/realtime', cors: { origin: '*' } })
export class RealtimeGateway implements OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);
  @WebSocketServer() server: Server;

  constructor(
    private readonly apiKeys: ApiKeysService,
    private readonly auth: AuthService,
    private readonly condos: CondominiumsService,
  ) {}

  async handleConnection(client: Socket): Promise<void> {
    const token = client.handshake.auth?.token as string | undefined;
    if (token) {
      const user = await this.auth.verify(token);
      if (!user) {
        client.emit('error', { message: 'Sessão inválida ou expirada' });
        client.disconnect(true);
        return;
      }
      if (user.condominiumId) {
        // Acesso de síndico: só os dispositivos do próprio condomínio.
        const ids = await this.condos.deviceIds(user.condominiumId);
        client.data.allowed = new Set(ids);
        ids.forEach((id) => client.join(`device:${id}`));
        client.join(`condo:${user.condominiumId}`);
        return;
      }
      client.join('all');
      return;
    }
    const key = (client.handshake.auth?.apiKey as string) ?? (client.handshake.headers['x-api-key'] as string);
    const apiKey = await this.apiKeys.validate(key);
    if (!apiKey || !apiKey.scopes.includes(ApiScope.REALTIME)) {
      client.emit('error', { message: 'Chave de API inválida ou sem escopo realtime' });
      client.disconnect(true);
      return;
    }
    client.join('all');
    this.logger.debug(`Cliente conectado: ${apiKey.name}`);
  }

  @SubscribeMessage('subscribe')
  subscribe(@ConnectedSocket() client: Socket, @MessageBody() body: { deviceIds?: string[] }) {
    const allowed = client.data.allowed as Set<string> | undefined;
    if (allowed) {
      const ids = (body?.deviceIds ?? []).filter((id) => allowed.has(id));
      return { subscribed: ids.length ? ids : [...allowed] };
    }
    const ids = body?.deviceIds ?? [];
    if (ids.length) {
      client.leave('all');
      ids.forEach((id) => client.join(`device:${id}`));
    }
    return { subscribed: ids.length ? ids : 'all' };
  }

  @OnEvent(Events.READINGS_INGESTED)
  onReadings(e: ReadingsIngestedEvent) {
    for (const r of e.readings) {
      this.server.to('all').to(`device:${r.deviceId}`).emit('reading', r);
    }
  }

  @OnEvent(Events.ALERT_OPENED)
  onAlertOpened(e: { alert: AlertEvent }) {
    this.alertRoom(e.alert).emit('alert', e.alert);
  }

  @OnEvent(Events.ALERT_UPDATED)
  onAlertUpdated(e: { alert: AlertEvent }) {
    this.alertRoom(e.alert).emit('alert', e.alert);
  }

  private alertRoom(a: AlertEvent) {
    let to = this.server.to('all');
    if (a.deviceId) to = to.to(`device:${a.deviceId}`);
    if (a.condominiumId) to = to.to(`condo:${a.condominiumId}`);
    return to;
  }

  @OnEvent(Events.DEVICE_STATUS_CHANGED)
  onStatus(e: DeviceStatusEvent) {
    this.server.to('all').to(`device:${e.deviceId}`).emit('device.status', e);
  }
}
