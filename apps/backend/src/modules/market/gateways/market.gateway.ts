import {
  WebSocketGateway,
  WebSocketServer,
  SubscribeMessage,
  MessageBody,
  ConnectedSocket,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
} from '@nestjs/websockets';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Logger } from '@nestjs/common';
import { Server, Socket } from 'socket.io';
import {
  corsOriginValidator,
  extractBearerToken,
  type AuthenticatedUser,
} from '../../../common';
import { SessionSecurityService } from '../../auth/services/session-security.service';
import type { JwtAccessPayload } from '../../auth/types';
import type { MarketSubscribePayload, MarketSubscribeResponse } from '../types';

interface SocketUserData {
  user?: AuthenticatedUser;
}

@WebSocketGateway({
  namespace: '/ws',
  cors: {
    origin: corsOriginValidator,
    credentials: true,
  },
})
export class MarketGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Server;

  private readonly logger = new Logger(MarketGateway.name);
  private readonly jwtAccessSecret: string;
  private readonly authInFlight = new Map<string, Promise<void>>();

  constructor(
    private readonly jwtService: JwtService,
    private readonly sessionSecurity: SessionSecurityService,
    config: ConfigService,
  ) {
    this.jwtAccessSecret = config.getOrThrow<string>('JWT_ACCESS_SECRET');
  }

  afterInit() {
    this.logger.log('Market WebSocket Gateway initialized on namespace /ws');
  }

  async handleConnection(client: Socket) {
    const authTask = this.authenticateSocket(client);
    this.authInFlight.set(client.id, authTask);
    try {
      await authTask;
    } finally {
      this.authInFlight.delete(client.id);
    }
    this.logger.log(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    this.authInFlight.delete(client.id);
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  private async authenticateSocket(client: Socket): Promise<void> {
    const token = this.extractBearerToken(client);
    if (!token) return;

    try {
      const payload = this.jwtService.verify<JwtAccessPayload>(token, {
        secret: this.jwtAccessSecret,
      });
      if (payload.type !== 'access') return;

      const allowed = await this.sessionSecurity.isAccessAllowed(
        payload.sub,
        payload.sessionId,
      );
      if (!allowed) return;

      (client.data as SocketUserData).user = {
        userId: payload.sub,
        email: payload.email,
        role: payload.role,
        sessionId: payload.sessionId,
      };
    } catch {
      // Leave client unauthenticated for private rooms; public market rooms still work
    }
  }

  private extractBearerToken(client: Socket): string | null {
    const authPayload = client.handshake.auth as
      Record<string, unknown> | undefined;
    return extractBearerToken(
      client.handshake.headers?.authorization,
      authPayload?.token,
    );
  }

  @SubscribeMessage('market.subscribe')
  handleSubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: MarketSubscribePayload,
  ): Promise<MarketSubscribeResponse> {
    return this.toggleMarketRooms(client, data, true);
  }

  @SubscribeMessage('market.unsubscribe')
  handleUnsubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: MarketSubscribePayload,
  ): Promise<MarketSubscribeResponse> {
    return this.toggleMarketRooms(client, data, false);
  }

  private async toggleMarketRooms(
    client: Socket,
    data: MarketSubscribePayload,
    subscribe: boolean,
  ): Promise<MarketSubscribeResponse> {
    const rawSymbol = data?.symbol || data?.market;
    if (!rawSymbol) {
      return { event: 'error', data: { message: 'symbol is required' } };
    }

    const symbol = rawSymbol.toUpperCase();
    const rooms = [
      `market:${symbol}`,
      `orderbook:${symbol}`,
      `trades:${symbol}`,
    ];
    await Promise.all(
      rooms.map((r) =>
        Promise.resolve(subscribe ? client.join(r) : client.leave(r)),
      ),
    );
    this.logger.log(
      `Client ${client.id} ${subscribe ? 'subscribed to' : 'unsubscribed from'} market:${symbol}`,
    );

    return {
      event: subscribe ? 'market.subscribed' : 'market.unsubscribed',
      data: { symbol, room: `market:${symbol}` },
    };
  }

  broadcastOrderBook(symbol: string, payload: unknown): void {
    if (!this.server) return;
    const sym = symbol.toUpperCase();
    this.server.to(`market:${sym}`).emit('orderbook.update', payload);
    this.server.to(`orderbook:${sym}`).emit('orderbook.update', payload);
    this.server.to(`orderbook:${sym}`).emit('ORDERBOOK_UPDATE', payload);
  }

  broadcastTrade(symbol: string, payload: unknown): void {
    if (!this.server) return;
    const sym = symbol.toUpperCase();
    this.server.to(`market:${sym}`).emit('trade.created', payload);
    this.server.to(`trades:${sym}`).emit('trade.created', payload);
    this.server.to(`trades:${sym}`).emit('TRADE', payload);
  }

  /** Broadcasts a private event to a specific user room (`user:<userId>`). */
  broadcastToUser(userId: string, event: string, payload: unknown): void {
    if (!this.server || !userId) return;
    this.server.to(`user:${userId}`).emit(event, payload);
  }

  @SubscribeMessage('user.subscribe')
  async handleUserSubscribe(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { userId?: string },
  ): Promise<{ event: string; data: unknown }> {
    const pendingAuth = this.authInFlight.get(client.id);
    if (pendingAuth) {
      await pendingAuth;
    }

    const authUser = (client.data as SocketUserData).user;
    if (!authUser) {
      return {
        event: 'error',
        data: { message: 'Authentication required for user room' },
      };
    }

    if (data?.userId && data.userId !== authUser.userId) {
      this.logger.warn(
        `Rejected cross-user subscription from user=${authUser.userId} target=${data.userId}`,
      );
      return {
        event: 'error',
        data: { message: 'Forbidden: cannot subscribe to another user room' },
      };
    }

    await client.join(`user:${authUser.userId}`);
    this.logger.log(
      `Client ${client.id} subscribed to user:${authUser.userId}`,
    );
    return { event: 'user.subscribed', data: { userId: authUser.userId } };
  }
}
