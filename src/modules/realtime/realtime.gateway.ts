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
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { ApiScope } from '../../common/enums.js';
import { AlertEvent, DeviceStatusEvent, Events, ReadingsIngestedEvent } from '../../common/events.js';
import { currentTenantId, runWithTenant } from '../../common/tenancy/tenant-context.js';
import { ApiKeysService } from '../api-keys/api-keys.service.js';
import { AuthService } from '../auth/auth.service.js';
import { AccessScope, allowedCondos } from '../auth/access.js';
import { UserRole } from '../auth/roles.js';
import { TenantsService } from '../tenants/tenants.service.js';
import { CondominiumsService } from '../condominiums/condominiums.service.js';

/**
 * Tempo real via Socket.IO no namespace /realtime.
 * Conexão: io('https://host/realtime', { auth: { apiKey: 'sk_sigmapi_...' } })
 * ou, no painel web, { auth: { token: '<token de sessão>' } }.
 * Eventos emitidos: reading, alert, device.status. Por padrão o cliente recebe tudo da própria empresa;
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
    @InjectDataSource() private readonly db: DataSource,
    private readonly tenants: TenantsService,
  ) {}

  /** Sala com tudo de uma empresa (cada cliente só entra na da própria empresa). */
  private room(tenantId: string) {
    return `tenant:${tenantId}`;
  }

  async handleConnection(client: Socket): Promise<void> {
    const token = client.handshake.auth?.token as string | undefined;
    if (token) {
      const user = await this.auth.verify(token);
      if (!user) {
        client.emit('error', { message: 'Sessão inválida ou expirada' });
        client.disconnect(true);
        return;
      }
      // Equipe da plataforma acessando uma empresa cliente (mesma regra do AdminKeyGuard).
      const home = await this.tenants.get(user.tenantId);
      if (!home.active) {
        client.disconnect(true);
        return;
      }
      // O leiturista só usa a tela de campo: não acompanha as leituras da empresa.
      if (user.role === UserRole.READER) {
        client.disconnect(true);
        return;
      }
      let tenantId = user.tenantId;
      const ref = client.handshake.auth?.tenant as string | undefined;
      if (ref && home.isPlatform && user.role === UserRole.ADMIN && user.accessScope === AccessScope.COMPANY) {
        const acting = await this.tenants.findBySlugOrId(ref);
        if (acting) tenantId = acting.id;
      }
      client.data.tenantId = tenantId;
      if (user.accessScope === AccessScope.UNIT) {
        // Morador: ainda sem tempo real (as salas são por condomínio e dispositivo).
        client.disconnect(true);
        return;
      }
      const condoIds = allowedCondos(user);
      if (condoIds) {
        // Síndico ou administradora: só os dispositivos dos próprios condomínios.
        const ids = await runWithTenant(tenantId, () => this.condos.deviceIdsOf(condoIds));
        client.data.allowed = new Set(ids);
        ids.forEach((id) => client.join(`device:${id}`));
        condoIds.forEach((id) => client.join(`condo:${id}`));
        return;
      }
      client.join(this.room(tenantId));
      return;
    }
    const key = (client.handshake.auth?.apiKey as string) ?? (client.handshake.headers['x-api-key'] as string);
    const apiKey = await this.apiKeys.validate(key);
    if (!apiKey || !apiKey.scopes.includes(ApiScope.REALTIME)) {
      client.emit('error', { message: 'Chave de API inválida ou sem escopo realtime' });
      client.disconnect(true);
      return;
    }
    client.data.tenantId = apiKey.tenantId;
    client.join(this.room(apiKey.tenantId));
    this.logger.debug(`Cliente conectado: ${apiKey.name}`);
  }

  @SubscribeMessage('subscribe')
  async subscribe(@ConnectedSocket() client: Socket, @MessageBody() body: { deviceIds?: string[] }) {
    const allowed = client.data.allowed as Set<string> | undefined;
    if (allowed) {
      const ids = (body?.deviceIds ?? []).filter((id) => allowed.has(id));
      return { subscribed: ids.length ? ids : [...allowed] };
    }
    const tenantId = client.data.tenantId as string;
    const wanted = (body?.deviceIds ?? []).filter((id) => typeof id === 'string' && /^[0-9a-f-]{36}$/i.test(id));
    if (!wanted.length) return { subscribed: 'all' };
    // Só dispositivos da própria empresa.
    const rows: { id: string }[] = await runWithTenant(tenantId, () => this.db.query(`SELECT id FROM devices WHERE id = ANY($1::uuid[])`, [wanted]));
    const ids = rows.map((r) => r.id);
    client.leave(this.room(tenantId));
    ids.forEach((id) => client.join(`device:${id}`));
    return { subscribed: ids };
  }

  @OnEvent(Events.READINGS_INGESTED)
  onReadings(e: ReadingsIngestedEvent) {
    for (const r of e.readings) {
      this.to(`device:${r.deviceId}`).emit('reading', r);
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

  /** Destino de um evento: a sala da empresa em que ele aconteceu, mais as salas pedidas. */
  private to(extra?: string) {
    const tenantId = currentTenantId();
    const rooms = [tenantId ? this.room(tenantId) : null, extra].filter((r): r is string => !!r);
    if (!rooms.length) return this.server.to('__none__');
    return this.server.to(rooms);
  }

  private alertRoom(a: AlertEvent) {
    let to = this.to(a.deviceId ? `device:${a.deviceId}` : undefined);
    if (a.condominiumId) to = to.to(`condo:${a.condominiumId}`);
    return to;
  }

  @OnEvent(Events.DEVICE_STATUS_CHANGED)
  onStatus(e: DeviceStatusEvent) {
    this.to(`device:${e.deviceId}`).emit('device.status', e);
  }
}
