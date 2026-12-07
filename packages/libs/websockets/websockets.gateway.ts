import { getDeploymentFromReader } from '@genfeedai/config/deployment';
import {
  AGENT_THREAD_ACCESS_REVOKED_EVENT_TYPE,
  AGENT_THREAD_STATUS_EVENT_TYPE,
} from '@genfeedai/contracts/constants';
import type {
  AgentChatAudience,
  AgentThreadAccessRevokedEvent,
  AgentThreadStatusEvent,
} from '@genfeedai/contracts/interfaces';
import {
  isBearerScheme,
  parseAuthorizationHeader,
} from '@libs/auth/authorization-header';
import {
  BetterAuthJwksVerifier,
  createBetterAuthJwksVerifierOptions,
  resolveBetterAuthBaseUrlFromConfig,
} from '@libs/auth/better-auth-jwks.verifier';
import type {
  AssetStatusData,
  BackgroundTaskUpdateData,
  ClientInfo,
  ConnectionStatus,
  FileProcessingData,
  IngredientStatusData,
  IngredientUpdateMessage,
  MediaFailedEvent,
  NotificationInboxUpdateData,
  PostStatusData,
  PostUpdateMessage,
  SubscriptionUpdateMessage,
  TrainingStatusData,
  VideoCompleteEvent,
  VideoProgressEvent,
  VoteCreateMessage,
} from '@libs/interfaces/websockets.interface';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime imports
import { LoggerService } from '@libs/logger/logger.service';
// biome-ignore lint/style/useImportType: NestJS DI requires runtime imports
import { RedisService } from '@libs/redis/redis.service';
import { Inject, Injectable } from '@nestjs/common';
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayConnection,
  type OnGatewayDisconnect,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketServer,
  WebSocketGateway as WSGateway,
} from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { countAgentThreadStatus } from './agent-thread-status.metrics';
import {
  ConnectionGuard,
  describeTokenFailure,
  type IConnectionRejection,
} from './connection-guard';
import { getOrganizationUserRoomName, getUserRoomName } from './room-name.util';
import {
  getMemberRoomNames,
  ThreadAccessDenials,
} from './thread-audience-routing';

@Injectable()
@WSGateway({
  namespace: '/',
})
export class WebSocketGateway
  implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect
{
  @WebSocketServer()
  server!: Server;

  private readonly context = { service: WebSocketGateway.name };
  private clients: Map<string, ClientInfo> = new Map();
  private userToSocket: Map<string, Set<string>> = new Map();
  private isServerReady = false;
  private readonly revokedThreadAccess = new ThreadAccessDenials();
  private readonly connectionGuard = new ConnectionGuard((message, detail) =>
    this.logger.warn(message, { ...this.context, ...detail }),
  );
  /** Lazily built once; `jose` caches the remote JWKS internally. */
  private betterAuthVerifier?: BetterAuthJwksVerifier;

  constructor(
    @Inject('ConfigService')
    private readonly configService: {
      get: (key: string) => string | undefined;
    }, // App-specific ConfigService
    private readonly redisService: RedisService,
    private readonly logger: LoggerService,
  ) {}

  afterInit(server: Server) {
    this.server = server;
    this.logger.log('WebSocket Gateway initialized', {
      ...this.context,
      hasAdapter: !!this.server?.sockets?.adapter,
      hasRooms: !!this.server?.sockets?.adapter?.rooms,
      hasSockets: !!this.server?.sockets,
      hasToMethod: typeof this.server?.to === 'function',
      serverExists: !!this.server,
      serverKeys: this.server ? Object.keys(this.server).slice(0, 10) : [],
      serverType: typeof this.server,
    });

    // Delay Redis subscription to ensure server.sockets.adapter is fully ready
    // Use setTimeout instead of setImmediate for more reliable initialization
    setTimeout(() => {
      this.isServerReady =
        !!this.server && typeof this.server.to === 'function';
      this.logger.log('WebSocket server ready, subscribing to Redis channels', {
        ...this.context,
        hasRooms: !!this.server?.sockets?.adapter?.rooms,
        isServerReady: this.isServerReady,
      });
      this.subscribeToRedisChannels();
    }, 100);
  }

  private isServerOperational(): boolean {
    return (
      this.isServerReady &&
      !!this.server &&
      typeof this.server.to === 'function'
    );
  }

  private warnServerNotReady(eventType: string, data?: unknown): void {
    this.logger.warn(
      `WebSocket server not initialized, skipping ${eventType} event`,
      { ...this.context, data },
    );
  }

  private getTargetRoom(userId: string, room?: string): string {
    return room ?? getUserRoomName(userId);
  }

  private subscribeToRedisChannels(): void {
    const channels = [
      'agent-chat',
      'video-progress',
      'video-complete',
      'media-failed',
      'notification-inbox',
      'ingredient-status',
      'post-status',
      'training-status',
      'file-processing',
      'asset-status',
      'article-status',
      'background-task-update',
      'generic-events',
    ];

    for (const channel of channels) {
      void this.redisService.subscribe(channel);
    }

    this.redisService.on('message', (channel: string, message: string) => {
      try {
        const data: unknown = JSON.parse(message);
        this.logger.debug('Received Redis message', {
          channel,
          serverState: {
            hasToMethod: typeof this.server?.to === 'function',
            serverExists: !!this.server,
          },
        });
        this.handleRedisMessage(channel, data);
      } catch (error: unknown) {
        this.logger.error(
          `Failed to parse Redis message from channel ${channel}`,
          error,
          this.context,
        );
      }
    });
  }

  async handleConnection(client: Socket) {
    const address = this.connectionGuard.admit(client);
    if (!address) {
      client.disconnect(true);
      return;
    }
    const { userId, organizationId, rejection } =
      await this.resolveClientIdentity(client);
    if (!userId) {
      this.connectionGuard.reject(address, {
        message: `Client ${client.id} connected without resolvable userId`,
        ...rejection,
      });
      client.disconnect();
      return;
    }
    await this.bindClientIdentity(client, userId, organizationId);

    this.logger.log(`Client ${client.id} connected for user ${userId}`, {
      organizationId,
      orgRoomJoined: organizationId ? `org-${organizationId}` : undefined,
      roomJoined: getUserRoomName(userId),
      userId,
    });

    // Send connection confirmation
    client.emit('connected', {
      organizationId,
      socketId: client.id,
      userId,
    });
  }

  private async resolveClientIdentity(client: Socket): Promise<{
    userId?: string;
    organizationId?: string;
    rejection?: IConnectionRejection;
  }> {
    if (this.hasMalformedBearerHeader(client)) {
      return {
        rejection: {
          message: `Rejected malformed Bearer authorization header for client ${client.id}`,
        },
      };
    }

    const token = this.extractToken(client);
    if (!token) {
      return {};
    }

    try {
      const { organizationId, sub } =
        await this.getBetterAuthVerifier().verify(token);

      return {
        organizationId,
        userId: sub,
      };
    } catch (error: unknown) {
      return {
        rejection: {
          detail: describeTokenFailure(error),
          message: `Failed to verify Better Auth token for client ${client.id}`,
        },
      };
    }
  }

  private unbindClientMaps(client: Socket, clientInfo: ClientInfo): void {
    const userSockets = this.userToSocket.get(clientInfo.userId);
    if (userSockets) {
      userSockets.delete(client.id);
      if (userSockets.size === 0) {
        this.userToSocket.delete(clientInfo.userId);
      }
    }

    this.clients.delete(client.id);
  }

  private async bindClientIdentity(
    client: Socket,
    userId: string,
    organizationId?: string,
  ): Promise<void> {
    const clientInfo: ClientInfo = {
      organizationId,
      socketId: client.id,
      userId,
    };

    this.clients.set(client.id, clientInfo);

    if (!this.userToSocket.has(userId)) {
      this.userToSocket.set(userId, new Set());
    }
    this.userToSocket.get(userId)?.add(client.id);

    await client.join(getUserRoomName(userId));

    if (organizationId) {
      await client.join(`org-${organizationId}`);
      await client.join(getOrganizationUserRoomName(organizationId, userId));
    }
  }

  private getBetterAuthVerifier(): BetterAuthJwksVerifier {
    if (!this.betterAuthVerifier) {
      const betterAuthBaseUrl = resolveBetterAuthBaseUrlFromConfig({
        get: (key) => this.configService.get(key),
      });
      if (
        !this.configService.get('BETTER_AUTH_URL')?.trim() &&
        !this.configService.get('API_BASE_URL')?.trim()
      ) {
        this.logger.warn(
          'BETTER_AUTH_URL and API_BASE_URL are unset; verifying socket JWTs against http://localhost:3010/v1/auth/jwks',
          this.context,
        );
      }
      this.betterAuthVerifier = new BetterAuthJwksVerifier(
        createBetterAuthJwksVerifierOptions(betterAuthBaseUrl),
      );
    }
    return this.betterAuthVerifier;
  }

  /**
   * A presented Authorization header that attempts the Bearer scheme but
   * fails strict parsing (blank token, or surplus whitespace-separated
   * fields — see `parseAuthorizationHeader`) is a malformed credential, not
   * an absent one. It must reject the socket rather than be silently
   * ignored in favor of `handshake.auth.token`. Non-Bearer schemes carry no
   * Bearer credential and stay on the normal path. Mirrors
   * `TerminalGateway.hasMalformedBearerHeader` and `CombinedAuthGuard`.
   */
  private hasMalformedBearerHeader(client: Socket): boolean {
    const headerToken = client.handshake.headers.authorization;
    if (typeof headerToken !== 'string') {
      return false;
    }

    return (
      isBearerScheme(headerToken) &&
      parseAuthorizationHeader(headerToken)?.normalizedScheme !== 'bearer'
    );
  }

  private extractToken(client: Socket): string | undefined {
    const authToken = client.handshake.auth?.token;
    if (typeof authToken === 'string' && authToken.length > 0) {
      return authToken;
    }

    const headerToken = client.handshake.headers.authorization;
    if (typeof headerToken === 'string') {
      const parsed = parseAuthorizationHeader(headerToken);
      return parsed?.normalizedScheme === 'bearer' ? parsed.token : undefined;
    }

    return undefined;
  }

  handleDisconnect(client: Socket) {
    this.connectionGuard.release(client.id);
    const clientInfo = this.clients.get(client.id);

    if (clientInfo) {
      this.unbindClientMaps(client, clientInfo);

      this.logger.log(
        `Client ${client.id} disconnected for user ${clientInfo.userId}`,
      );
    }
  }

  /**
   * Emits to this instance's own sockets only. Every handler fed by a Redis
   * pub/sub channel runs on every notifications instance, so a cluster-wide
   * `server.to(...)` would be relayed by the Socket.IO Redis adapter to the
   * other instances and each client would get the event once per instance.
   */
  private emitLocal(
    target: string | string[],
    event: string,
    payload: unknown,
  ): void {
    this.server.local.to(target).emit(event, payload);
  }

  private handleRedisMessage(channel: string, data: unknown) {
    switch (channel) {
      case 'agent-chat':
        this.handleAgentChat(
          data as {
            type: string;
            data: { userId: string; threadId: string };
          },
        );
        break;

      case 'video-progress':
        this.handleVideoProgress(data as VideoProgressEvent);
        break;

      case 'video-complete':
        this.handleVideoComplete(data as VideoCompleteEvent);
        break;

      case 'media-failed':
        this.handleMediaFailed(data as MediaFailedEvent);
        break;

      case 'notification-inbox':
        this.handleNotificationInboxUpdate(data as NotificationInboxUpdateData);
        break;

      case 'ingredient-status':
        this.handleIngredientStatus(data as IngredientStatusData);
        break;

      case 'post-status':
        this.handlePublicationStatus(data as PostStatusData);
        break;

      case 'training-status':
        this.handleTrainingStatus(data as TrainingStatusData);
        break;

      case 'file-processing':
        this.handleFileProcessing(data as FileProcessingData);
        break;

      case 'asset-status':
        this.handleAssetStatus(data as AssetStatusData);
        break;

      case 'article-status':
        this.handleArticleStatus(
          data as {
            articleId: string;
            status: string;
            userId: string;
            metadata?: unknown;
          },
        );
        break;

      case 'background-task-update':
        this.handleBackgroundTaskUpdate(data as BackgroundTaskUpdateData);
        break;

      case 'generic-events':
        this.handleGenericEvent(data as { path: string; data: unknown });
        break;

      default:
        this.logger.warn(`Unknown channel: ${channel}`);
    }
  }

  private handleAgentChat(event: {
    type: string;
    data: {
      organizationId?: string;
      threadId: string;
      userId: string;
    } & AgentChatAudience;
  }): void {
    if (!this.isServerOperational()) {
      this.warnServerNotReady('agent-chat', event);
      return;
    }

    const { type, data } = event;
    if (type === AGENT_THREAD_STATUS_EVENT_TYPE) {
      this.handleAgentThreadStatus(
        data as Partial<AgentThreadStatusEvent> & AgentChatAudience,
      );
      return;
    }
    if (type === AGENT_THREAD_ACCESS_REVOKED_EVENT_TYPE) {
      this.handleAgentThreadAccessRevoked(
        data as Partial<AgentThreadAccessRevokedEvent>,
      );
      return;
    }

    if (Array.isArray(data?.recipientUserIds) && data.organizationId) {
      const { recipientUserIds, ...payload } = data;
      this.emitToThreadAudience(
        type,
        payload,
        data.organizationId,
        data.threadId,
        recipientUserIds,
      );
      return;
    }

    if (!data?.userId) {
      return;
    }

    this.emitLocal(getUserRoomName(data.userId), type, data);

    this.logger.debug(
      `Sent ${type} to ${getUserRoomName(data.userId)} for thread ${data.threadId}`,
    );
  }

  private resolveMemberRooms(
    organizationId: string,
    userIds: readonly string[],
  ): string[] {
    return getMemberRoomNames(
      organizationId,
      userIds,
      getDeploymentFromReader((key) => this.configService.get(key)) ===
        'self-hosted',
    );
  }

  /**
   * Delivers a thread's event to the members the API resolved with the thread
   * access check (#9938). The gateway routes by that list and never decides
   * access itself; the list is not sent on to the sockets.
   */
  private emitToThreadAudience(
    type: string,
    payload: unknown,
    organizationId: string,
    threadId: string,
    recipientUserIds: readonly string[],
  ): string[] {
    const userIds = this.revokedThreadAccess.filter(
      organizationId,
      threadId,
      recipientUserIds,
    );
    if (userIds.length === 0) {
      return [];
    }
    const rooms = this.resolveMemberRooms(organizationId, userIds);
    this.emitLocal(rooms, type, payload);
    this.logger.debug(
      `Sent ${type} to ${userIds.length} member(s) for thread ${threadId}`,
    );
    return rooms;
  }

  /**
   * A member lost access to a thread (#9938). Their sockets for the thread's
   * organization are told so the open stream ends, and the thread's events stop
   * reaching them even if another API process still holds an older audience.
   */
  private handleAgentThreadAccessRevoked(
    data: Partial<AgentThreadAccessRevokedEvent>,
  ): void {
    const { organizationId, threadId, userId } = data;
    if (!organizationId || !threadId || !userId) {
      this.logger.warn('Dropped thread access revoke without scope', {
        ...this.context,
        threadId,
      });
      return;
    }

    this.revokedThreadAccess.deny(organizationId, threadId, userId);
    this.emitLocal(
      this.resolveMemberRooms(organizationId, [userId]),
      AGENT_THREAD_ACCESS_REVOKED_EVENT_TYPE,
      {
        organizationId,
        threadId,
        timestamp: data.timestamp,
        userId,
      },
    );
    this.logger.debug(`Sent thread access revoke for thread ${threadId}`);
  }

  /**
   * A thread's run status changed (#5636). The API names the members with live
   * access to the thread (#9938); the event goes to their sockets that
   * authenticated for the thread's organization — never to a user's sockets for
   * another organization and never to anyone the API did not name. An event
   * that does not name an organization and a user is dropped: there is no
   * unscoped fallback.
   */
  private handleAgentThreadStatus(
    data: Partial<AgentThreadStatusEvent> & AgentChatAudience,
  ): void {
    const { recipientUserIds, ...event } = data;
    const { organizationId, threadId, userId } = event;
    if (!organizationId || !userId || !threadId) {
      countAgentThreadStatus('dropped', 1, { reason: 'missing_scope' });
      this.logger.warn('Dropped thread status without organization or user', {
        ...this.context,
        threadId,
      });
      return;
    }

    const rooms = this.emitToThreadAudience(
      AGENT_THREAD_STATUS_EVENT_TYPE,
      event,
      organizationId,
      threadId,
      recipientUserIds?.length ? recipientUserIds : [userId],
    );
    const adapterRooms = this.server.sockets?.adapter?.rooms;
    const recipients = new Set<string>();
    for (const room of rooms) {
      for (const socketId of adapterRooms?.get(room) ?? []) {
        recipients.add(socketId);
      }
    }
    countAgentThreadStatus('delivered', recipients.size);
  }

  private handleVideoProgress(data: VideoProgressEvent): void {
    if (!this.isServerOperational()) {
      this.warnServerNotReady('video-progress', data);
      return;
    }

    const { path, progress, userId, room } = data;
    const targetRoom = this.getTargetRoom(userId, room);

    this.emitLocal(targetRoom, path, {
      progress,
      status: 'processing',
      timestamp: new Date().toISOString(),
    });

    // Also emit with channel name for activities dropdown subscribers
    this.emitLocal(targetRoom, 'video-progress', {
      progress,
      status: 'processing',
      timestamp: new Date().toISOString(),
    });

    this.logger.debug(`Sent video progress to ${targetRoom}: ${path}`);
  }

  private handleVideoComplete(data: VideoCompleteEvent): void {
    if (!this.isServerOperational()) {
      this.warnServerNotReady('video-complete', data);
      return;
    }

    const { path, result, userId, room } = data;
    const targetRoom = this.getTargetRoom(userId, room);

    const roomMembers = this.server.sockets?.adapter?.rooms?.get(targetRoom);
    this.logger.log('WebSocket handleVideoComplete - Room check', {
      allRooms: this.server.sockets?.adapter?.rooms
        ? Array.from(this.server.sockets.adapter.rooms.keys()).filter((r) =>
            r.startsWith('user-'),
          )
        : [],
      path,
      room,
      roomMembersCount: roomMembers?.size ?? 0,
      targetRoom,
      userId,
    });

    this.emitLocal(targetRoom, path, {
      result,
      status: 'completed',
      timestamp: new Date().toISOString(),
    });

    // Also emit with channel name for activities dropdown subscribers
    this.emitLocal(targetRoom, 'video-complete', {
      result,
      status: 'completed',
      timestamp: new Date().toISOString(),
    });

    this.logger.log(`Sent video complete to ${targetRoom}: ${path}`);
  }

  private handleMediaFailed(data: MediaFailedEvent): void {
    if (!this.isServerOperational()) {
      this.warnServerNotReady('media-failed');
      return;
    }

    const { path, error, userId, room } = data;
    const targetRoom = this.getTargetRoom(userId, room);
    const payload = {
      error,
      status: 'failed',
      timestamp: new Date().toISOString(),
    };

    try {
      const destination = this.server.local.to(targetRoom);
      destination.emit(path, payload);
      // Keep the channel event for activities dropdown subscribers.
      destination.emit('media-failed', payload);
    } catch {
      this.logger.error(
        'WebSocket media failure notification dispatch failed',
        undefined,
        this.context,
      );
    }
  }

  private handleNotificationInboxUpdate(
    data: NotificationInboxUpdateData,
  ): void {
    if (!this.isServerOperational()) {
      this.warnServerNotReady('notification-inbox', data);
      return;
    }

    // The payload only names the organization; clients re-read their inbox.
    for (const userId of data.userIds ?? []) {
      this.emitLocal(getUserRoomName(userId), 'notification-inbox', {
        organizationId: data.organizationId,
      });
    }
  }

  private handleIngredientStatus(data: IngredientStatusData): void {
    if (!this.isServerOperational()) {
      this.warnServerNotReady('ingredient-status', data);
      return;
    }

    const { ingredientId, status, userId, metadata } = data;
    const path = `/ingredients/${ingredientId}/status`;

    this.emitLocal(getUserRoomName(userId), path, {
      ingredientId,
      metadata,
      status,
      timestamp: new Date().toISOString(),
    });

    this.logger.log(
      `Sent ingredient status update for ${ingredientId} to user ${userId}`,
    );
  }

  private handlePublicationStatus(data: PostStatusData): void {
    if (!this.isServerOperational()) {
      this.warnServerNotReady('post-status', data);
      return;
    }

    const { postId, status, userId, metadata } = data;
    const path = `/posts/${postId}/status`;

    this.emitLocal(getUserRoomName(userId), path, {
      metadata,
      postId,
      status,
      timestamp: new Date().toISOString(),
    });

    this.logger.log(`Sent post status update for ${postId} to user ${userId}`);
  }

  private handleTrainingStatus(data: TrainingStatusData): void {
    if (!this.isServerOperational()) {
      this.warnServerNotReady('training-status', data);
      return;
    }

    const { trainingId, status, userId, progress } = data;
    const path = `/trainings/${trainingId}/status`;

    this.emitLocal(getUserRoomName(userId), path, {
      progress,
      status,
      timestamp: new Date().toISOString(),
      trainingId,
    });

    this.logger.log(
      `Sent training status update for ${trainingId} to user ${userId}`,
    );
  }

  private handleFileProcessing(data: FileProcessingData): void {
    if (!this.isServerOperational()) {
      this.warnServerNotReady('file-processing', data);
      return;
    }

    const { jobId, type, status, progress, userId, ingredientId } = data;
    const path = `/files/${ingredientId}/${type}`;

    this.emitLocal(getUserRoomName(userId), path, {
      ingredientId,
      jobId,
      progress,
      status,
      timestamp: new Date().toISOString(),
      type,
    });

    this.logger.debug(
      `Sent file processing update for ${ingredientId} to user ${userId}`,
    );
  }

  private handleAssetStatus(data: AssetStatusData): void {
    if (!this.isServerOperational()) {
      this.warnServerNotReady('asset-status', data);
      return;
    }

    const { assetId, status, userId, metadata } = data;

    this.emitLocal(getUserRoomName(userId), 'asset-status', {
      assetId,
      metadata,
      status,
      timestamp: new Date().toISOString(),
    });

    this.logger.log(
      `Sent asset status update for ${assetId} to user ${userId}: ${status}`,
    );
  }

  private handleArticleStatus(data: {
    articleId: string;
    status: string;
    userId: string;
    metadata?: unknown;
  }): void {
    if (!this.isServerOperational()) {
      this.warnServerNotReady('article-status', data);
      return;
    }

    const { articleId, status, userId, metadata } = data;

    this.emitLocal(getUserRoomName(userId), 'article-status', {
      articleId,
      metadata,
      status,
      timestamp: new Date().toISOString(),
    });

    this.logger.log(
      `Sent article status update for ${articleId} to user ${userId}: ${status}`,
    );
  }

  private handleBackgroundTaskUpdate(data: BackgroundTaskUpdateData): void {
    if (!this.isServerOperational()) {
      this.warnServerNotReady('background-task-update', data);
      return;
    }

    const { userId, room } = data;
    const targetRoom = this.getTargetRoom(userId, room);

    this.emitLocal(targetRoom, 'background-task-update', data);

    this.logger.debug(
      `Sent background-task-update to ${targetRoom}: ${data.status}`,
    );
  }

  private handleGenericEvent(data: { path: string; data: unknown }): void {
    if (!this.isServerOperational()) {
      this.warnServerNotReady('generic-event', data);
      return;
    }

    const { path, data: eventData } = data;
    const eventDataObj =
      eventData && typeof eventData === 'object'
        ? (eventData as Record<string, unknown>)
        : {};

    const userId = eventDataObj?.userId as string | undefined;
    const room = eventDataObj?.room as string | undefined;
    const payload = { ...eventDataObj, timestamp: new Date().toISOString() };

    if (room) {
      this.emitLocal(room, path, payload);
      this.logger.debug(`Sent generic event to room ${room}: ${path}`);
    } else if (userId) {
      this.emitLocal(getUserRoomName(userId), path, payload);
      this.logger.debug(`Sent generic event to user ${userId}: ${path}`);
    } else {
      this.server.local.emit(path, payload);
      this.logger.warn(`Broadcast generic event to all clients: ${path}`);
    }
  }

  private async publishToApi(
    channel: string,
    data: Record<string, unknown>,
    client: Socket,
    clientInfo: ClientInfo,
  ): Promise<{ message: string; success: boolean }> {
    await this.redisService.publish(channel, {
      ...data,
      socketId: client.id,
      userId: clientInfo.userId,
    });
    return { message: 'Request sent', success: true };
  }

  @SubscribeMessage('ingredient:update')
  async handleIngredientUpdate(
    @MessageBody() data: IngredientUpdateMessage,
    @ConnectedSocket() client: Socket,
  ): Promise<{ error: string } | { message: string; success: boolean }> {
    const clientInfo = this.clients.get(client.id);
    if (!clientInfo) {
      return { error: 'Unauthorized' };
    }
    return this.publishToApi('api:ingredient:update', data, client, clientInfo);
  }

  @SubscribeMessage('post:update')
  async handlePostUpdate(
    @MessageBody() data: PostUpdateMessage,
    @ConnectedSocket() client: Socket,
  ): Promise<{ error: string } | { message: string; success: boolean }> {
    const clientInfo = this.clients.get(client.id);
    if (!clientInfo) {
      return { error: 'Unauthorized' };
    }
    return this.publishToApi('api:post:update', data, client, clientInfo);
  }

  @SubscribeMessage('vote:create')
  async handleVoteCreate(
    @MessageBody() data: VoteCreateMessage,
    @ConnectedSocket() client: Socket,
  ): Promise<{ error: string } | { message: string; success: boolean }> {
    const clientInfo = this.clients.get(client.id);
    if (!clientInfo) {
      return { error: 'Unauthorized' };
    }
    return this.publishToApi('api:vote:create', data, client, clientInfo);
  }

  @SubscribeMessage('subscription:update')
  async handleSubscriptionUpdate(
    @MessageBody() data: SubscriptionUpdateMessage,
    @ConnectedSocket() client: Socket,
  ): Promise<{ error: string } | { message: string; success: boolean }> {
    const clientInfo = this.clients.get(client.id);
    if (!clientInfo) {
      return { error: 'Unauthorized' };
    }
    await this.redisService.publish('api:subscription:update', {
      ...data,
      organizationId: clientInfo.organizationId,
      socketId: client.id,
      userId: clientInfo.userId,
    });
    return { message: 'Request sent', success: true };
  }

  emitToUser(userId: string, event: string, data: unknown): void {
    if (!this.isServerOperational()) {
      this.logger.warn('WebSocket server not ready, skipping emitToUser', {
        ...this.context,
        event,
        userId,
      });
      return;
    }
    this.server.to(getUserRoomName(userId)).emit(event, data);
  }

  emitToOrganization(
    organizationId: string,
    event: string,
    data: unknown,
  ): void {
    if (!this.isServerOperational()) {
      this.logger.warn(
        'WebSocket server not ready, skipping emitToOrganization',
        {
          ...this.context,
          event,
          organizationId,
        },
      );
      return;
    }
    this.server.to(`org-${organizationId}`).emit(event, data);
  }

  getConnectionStatus(): ConnectionStatus {
    return {
      totalClients: this.clients.size,
      totalUsers: this.userToSocket.size,
      users: Array.from(this.userToSocket.entries()).map(
        ([userId, sockets]) => ({
          connections: sockets.size,
          userId,
        }),
      ),
    };
  }
}
