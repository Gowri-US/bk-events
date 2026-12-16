import { Logger, OnModuleDestroy } from '@nestjs/common';
import { ConnectedSocket, MessageBody, OnGatewayConnection, SubscribeMessage, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Subscription } from 'rxjs';
import type { Server, Socket } from 'socket.io';
import { PrismaService } from '../../infra/prisma/prisma.service.js';
import { RealtimeBus } from '../../infra/realtime/realtime.bus.js';
import { AuthService } from '../auth/auth.service.js';
import { TokenService } from '../auth/token.service.js';
import type { AuthUser } from '../auth/auth.types.js';
import { ChatService } from './chat.service.js';

/**
 * Realtime chat (docs/11 §16.8: `/ws`, events message:new, message:read, typing).
 * Auth: `io(url, { path: '/ws', auth: { token: <access JWT> } })`. Rooms: `user:{id}` and `vendor:{id}` (team members).
 * Single instance for now; add the Socket.IO Redis adapter when the API scales out (docs/08 AD-13).
 */
@WebSocketGateway({ path: '/ws', cors: { origin: (process.env.CORS_ORIGINS ?? '').split(',').filter(Boolean), credentials: true } })
export class ChatGateway implements OnGatewayConnection, OnModuleDestroy {
  private readonly logger = new Logger(ChatGateway.name);
  private readonly sub: Subscription;
  private readonly busSub: Subscription;
  @WebSocketServer() server!: Server;

  constructor(
    private readonly tokens: TokenService,
    private readonly auth: AuthService,
    private readonly prisma: PrismaService,
    chat: ChatService,
    bus: RealtimeBus,
  ) {
    this.sub = chat.events$.subscribe((e) => {
      this.server?.to(`user:${e.customerId}`).to(`vendor:${e.vendorId}`).emit(e.type, { conversation_id: e.conversationId, ...e.payload });
    });
    // Booking status changes etc. (booking:updated) for live lists and badges in both apps.
    this.busSub = bus.events$.subscribe((e) => {
      if (this.server) this.server.to(e.rooms).emit(e.type, e.payload);
    });
  }

  onModuleDestroy(): void {
    this.sub.unsubscribe();
    this.busSub.unsubscribe();
  }

  async handleConnection(client: Socket): Promise<void> {
    try {
      const raw = (client.handshake.auth?.token as string | undefined) ?? (client.handshake.headers.authorization ?? '').replace(/^Bearer /, '');
      const user = await this.tokens.verifyAccess(raw);
      if (!(await this.auth.isSessionActive(user.sessionId))) throw new Error('session revoked');
      client.data.user = user;
      await client.join(`user:${user.userId}`);
      if (user.app === 'VENDOR') {
        const teams = await this.prisma.vendorStaff.findMany({
          where: { userId: user.userId, status: 'ACTIVE', deletedAt: null, role: { in: ['OWNER', 'MANAGER', 'COORDINATOR'] } },
          select: { vendorId: true },
        });
        await Promise.all(teams.map(async (t) => client.join(`vendor:${t.vendorId}`)));
        client.data.vendorIds = teams.map((t) => t.vendorId);
      }
    } catch (e) {
      client.emit('error', { code: 'UNAUTHENTICATED', message: 'Invalid or expired token' });
      client.disconnect(true);
      this.logger.debug(`ws rejected: ${(e as Error).message}`);
    }
  }

  /** Typing indicator: forwarded to the other side only if the sender belongs to the conversation. */
  @SubscribeMessage('typing')
  async typing(@ConnectedSocket() client: Socket, @MessageBody() body: { conversation_id?: string }) {
    const user = client.data.user as AuthUser | undefined;
    if (!user || typeof body?.conversation_id !== 'string') return;
    const c = await this.prisma.conversation.findUnique({ where: { id: body.conversation_id }, select: { customerId: true, vendorId: true } }).catch(() => null);
    if (!c) return;
    const vendorIds = (client.data.vendorIds as string[] | undefined) ?? [];
    if (c.customerId === user.userId) client.to(`vendor:${c.vendorId}`).emit('typing', { conversation_id: body.conversation_id, from: 'customer' });
    else if (vendorIds.includes(c.vendorId)) client.to(`user:${c.customerId}`).emit('typing', { conversation_id: body.conversation_id, from: 'vendor' });
  }
}
