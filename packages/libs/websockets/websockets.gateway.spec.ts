import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';
import { WebSocketGateway } from '@libs/websockets/websockets.gateway';
import type { Server, Socket } from 'socket.io';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type Mocked,
  vi,
} from 'vitest';

const verifyMock = vi.hoisted(() => vi.fn());

vi.mock('@libs/auth/better-auth-jwks.verifier', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@libs/auth/better-auth-jwks.verifier')
    >();
  return {
    ...actual,
    BetterAuthJwksVerifier: class {
      verify = verifyMock;
    },
  };
});

/** A complete socket.io handshake; tests override what they exercise. */
function handshake(
  overrides: Partial<Socket['handshake']>,
): Socket['handshake'] {
  return {
    address: '127.0.0.1',
    auth: {},
    headers: {},
    issued: 0,
    query: {},
    secure: false,
    time: '',
    url: '/socket.io/',
    xdomain: false,
    ...overrides,
  };
}

describe('WebSocketGateway', () => {
  let gateway: WebSocketGateway;

  const mockRedisService: Mocked<
    Pick<RedisService, 'on' | 'subscribe' | 'unsubscribe' | 'publish'>
  > = {
    on: vi.fn(),
    publish: vi.fn(),
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
  };

  const mockLoggerService = createMockLogger();

  const mockConfigService = {
    get: vi.fn<(key: string) => string | undefined>(),
  };

  const mockServer: Pick<Server, 'emit' | 'to'> = {
    emit: vi.fn(),
    to: vi.fn().mockReturnThis(),
  };

  const createMockSocket = (
    overrides: Partial<Socket> = {},
  ): Partial<Socket> => ({
    disconnect: vi.fn(),
    emit: vi.fn(),
    handshake: handshake({
      auth: {},
      headers: {},
      query: {
        organizationId: 'org-123',
        userId: 'user-123',
      },
    }),
    id: 'socket-123',
    join: vi.fn().mockResolvedValue(undefined),
    leave: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    gateway = new WebSocketGateway(
      mockConfigService,
      mockRedisService as unknown as RedisService,
      mockLoggerService,
    );

    gateway.server = mockServer as unknown as Server;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('should initialize and subscribe to Redis channels after startup delay', () => {
    gateway.afterInit(mockServer as unknown as Server);
    vi.advanceTimersByTime(100);

    expect(mockLoggerService.log).toHaveBeenCalledWith(
      expect.stringContaining('WebSocket Gateway initialized'),
      expect.any(Object),
    );

    expect(mockRedisService.subscribe).toHaveBeenCalledTimes(13);
    expect(mockRedisService.on).toHaveBeenCalledWith(
      'message',
      expect.any(Function),
    );
  });

  it('disconnects query-identity clients without a verified token', async () => {
    const socket = createMockSocket();

    await gateway.handleConnection(socket as Socket);

    expect(socket.disconnect).toHaveBeenCalledOnce();
    expect(socket.join).not.toHaveBeenCalled();
    expect(socket.emit).not.toHaveBeenCalledWith(
      'connected',
      expect.any(Object),
    );
  });

  it('should disconnect client when userId cannot be resolved', async () => {
    const socket = createMockSocket({
      handshake: handshake({
        auth: {},
        headers: {},
        query: {},
      }),
    });

    await gateway.handleConnection(socket as Socket);

    expect(socket.disconnect).toHaveBeenCalledOnce();
  });

  it.each([
    ['surplus fields (exploit shape)', 'Bearer junk validJWT'],
    ['wrong scheme', 'Basic validJWT'],
    ['single field', 'Bearer'],
  ])(
    // Regression coverage for #5206: `headerToken.split(' ').pop()` used to
    // take the LAST whitespace-separated field, so a header like
    // `Bearer junk <validJWT>` would still extract and verify `validJWT`.
    'never extracts a token from a malformed Authorization header (%s)',
    async (_label, authorization) => {
      const socket = createMockSocket({
        handshake: handshake({
          auth: {},
          headers: { authorization },
          query: {},
        }),
      });

      await gateway.handleConnection(socket as Socket);

      expect(verifyMock).not.toHaveBeenCalled();
      expect(socket.disconnect).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ['surplus fields', 'Bearer junk validJWT'],
    ['single field', 'Bearer'],
    ['lowercase scheme, single field', 'bearer'],
  ])(
    // #5350: a malformed presented Bearer header must reject the socket,
    // never be silently ignored in favor of a valid `handshake.auth.token`.
    'rejects a %s Bearer header even with a valid auth.token present',
    async (_label, authorization) => {
      verifyMock.mockResolvedValue({
        organizationId: 'org-signed',
        sub: 'aaaaaaaa-0000-0000-0000-000000000001',
      });
      const socket = createMockSocket({
        handshake: {
          auth: { token: 'header.payload.signature' },
          headers: { authorization },
          query: {},
        } as unknown as Socket['handshake'],
      });

      await gateway.handleConnection(socket as Socket);

      expect(verifyMock).not.toHaveBeenCalled();
      expect(socket.join).not.toHaveBeenCalled();
      expect(socket.disconnect).toHaveBeenCalledOnce();
    },
  );

  it.each([
    ['well-formed Bearer', 'Bearer header.payload.signature'],
    ['non-Bearer scheme', 'Basic proxy-credential'],
    ['no header', undefined],
  ])(
    // #5350: only a malformed Bearer attempt is rejected; every other header
    // shape keeps the normal `handshake.auth.token` path.
    'authenticates via auth.token with %s Authorization header',
    async (_label, authorization) => {
      verifyMock.mockResolvedValue({
        organizationId: 'org-signed',
        sub: 'aaaaaaaa-0000-0000-0000-000000000001',
      });
      const socket = createMockSocket({
        handshake: {
          auth: { token: 'auth.payload.signature' },
          headers: authorization ? { authorization } : {},
          query: {},
        } as unknown as Socket['handshake'],
      });

      await gateway.handleConnection(socket as Socket);

      expect(verifyMock).toHaveBeenCalledExactlyOnceWith(
        'auth.payload.signature',
      );
      expect(socket.disconnect).not.toHaveBeenCalled();
      expect(socket.emit).toHaveBeenCalledWith(
        'connected',
        expect.objectContaining({
          userId: 'aaaaaaaa-0000-0000-0000-000000000001',
        }),
      );
    },
  );

  it('verifies a well-formed Bearer header and disconnects when verification fails', async () => {
    verifyMock.mockRejectedValue(new Error('invalid signature'));
    const socket = createMockSocket({
      handshake: handshake({
        auth: {},
        headers: { authorization: 'Bearer stale.payload.signature' },
        query: {},
      }),
    });

    await gateway.handleConnection(socket as Socket);

    expect(verifyMock).toHaveBeenCalledExactlyOnceWith(
      'stale.payload.signature',
    );
    expect(socket.join).not.toHaveBeenCalled();
    expect(socket.disconnect).toHaveBeenCalledOnce();
  });

  it('falls back to API_BASE_URL for JWKS when BETTER_AUTH_URL is unset', async () => {
    mockConfigService.get.mockImplementation((key: string) => {
      if (key === 'API_BASE_URL') {
        return 'https://api.genfeed.ai';
      }
      return undefined;
    });
    verifyMock.mockResolvedValue({
      organizationId: 'org-signed',
      sub: 'aaaaaaaa-0000-0000-0000-000000000001',
    });
    const socket = createMockSocket({
      handshake: handshake({
        auth: { token: 'header.payload.signature' },
        headers: {},
        query: {},
      }),
    });

    await gateway.handleConnection(socket as Socket);

    expect(mockConfigService.get).toHaveBeenCalledWith('BETTER_AUTH_URL');
    expect(mockConfigService.get).toHaveBeenCalledWith('API_BASE_URL');
    expect(socket.disconnect).not.toHaveBeenCalled();
    expect(socket.emit).toHaveBeenCalledWith(
      'connected',
      expect.objectContaining({
        organizationId: 'org-signed',
        userId: 'aaaaaaaa-0000-0000-0000-000000000001',
      }),
    );
    expect(mockLoggerService.warn).not.toHaveBeenCalledWith(
      expect.stringContaining('localhost:3010'),
      expect.any(Object),
    );
  });

  it('resolves websocket identity from a verified Better Auth token', async () => {
    mockConfigService.get.mockReturnValue('http://localhost:3010');
    verifyMock.mockResolvedValue({
      organizationId: 'org-signed',
      sub: 'aaaaaaaa-0000-0000-0000-000000000001',
    });
    const socket = createMockSocket({
      handshake: handshake({
        auth: { token: 'header.payload.signature' },
        headers: {},
        query: {
          organizationId: 'org-query',
          userId: 'user-query',
        },
      }),
    });

    await gateway.handleConnection(socket as Socket);

    expect(verifyMock).toHaveBeenCalledWith('header.payload.signature');
    // `sub` (User.id) wins over the query userId.
    expect(socket.join).toHaveBeenCalledWith(
      'user:aaaaaaaa-0000-0000-0000-000000000001',
    );
    // Signed org wins over the forged query org.
    expect(socket.join).toHaveBeenCalledWith('org-org-signed');
    expect(socket.join).not.toHaveBeenCalledWith('org-org-query');
    expect(socket.emit).toHaveBeenCalledWith(
      'connected',
      expect.objectContaining({
        organizationId: 'org-signed',
        userId: 'aaaaaaaa-0000-0000-0000-000000000001',
      }),
    );
  });

  it('does not join an org room when a verified token has no org claim', async () => {
    mockConfigService.get.mockReturnValue('http://localhost:3010');
    verifyMock.mockResolvedValue({
      sub: 'aaaaaaaa-0000-0000-0000-000000000001',
    });
    const socket = createMockSocket({
      handshake: handshake({
        auth: { token: 'header.payload.signature' },
        headers: {},
        query: {
          organizationId: 'org-query',
          userId: 'user-query',
        },
      }),
    });

    await gateway.handleConnection(socket as Socket);

    expect(socket.join).toHaveBeenCalledWith(
      'user:aaaaaaaa-0000-0000-0000-000000000001',
    );
    expect(socket.join).not.toHaveBeenCalledWith('org-org-query');
    expect(socket.emit).toHaveBeenCalledWith(
      'connected',
      expect.objectContaining({
        organizationId: undefined,
        userId: 'aaaaaaaa-0000-0000-0000-000000000001',
      }),
    );
  });

  it('disconnects when Better Auth verification throws', async () => {
    mockConfigService.get.mockReturnValue('http://localhost:3010');
    const verificationError = Object.assign(new Error('invalid signature'), {
      code: 'ERR_JWT_EXPIRED',
      payload: { email: 'must-not-be-logged@example.test' },
    });
    verifyMock.mockRejectedValue(verificationError);
    const socket = createMockSocket({
      handshake: handshake({
        auth: { token: 'bad.token.here' },
        headers: {},
        query: {
          organizationId: 'org-query',
          userId: 'user-query',
        },
      }),
    });

    await gateway.handleConnection(socket as Socket);

    expect(verifyMock).toHaveBeenCalledWith('bad.token.here');
    expect(socket.disconnect).toHaveBeenCalledOnce();
    expect(socket.join).not.toHaveBeenCalledWith('user:user-query');
    expect(socket.join).not.toHaveBeenCalledWith('org-org-query');
    expect(socket.emit).not.toHaveBeenCalledWith(
      'connected',
      expect.any(Object),
    );
    expect(mockLoggerService.warn).toHaveBeenCalledWith(
      expect.stringContaining('Failed to verify Better Auth token'),
      expect.objectContaining({
        errorCode: 'ERR_JWT_EXPIRED',
        errorName: 'Error',
      }),
    );
    expect(mockLoggerService.warn).not.toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ error: expect.anything() }),
    );
  });

  describe('rejected connections', () => {
    const rejectedSocket = (id: string, address = '203.0.113.7') =>
      createMockSocket({
        handshake: handshake({
          address,
          auth: {},
          headers: {},
          query: {},
        }),
        id,
      });

    it('writes a bounded number of log lines for many rejected connections', async () => {
      for (let index = 0; index < 500; index += 1) {
        await gateway.handleConnection(
          rejectedSocket(`socket-${index}`) as Socket,
        );
      }

      expect(mockLoggerService.warn.mock.calls.length).toBeLessThanOrEqual(3);
      expect(mockLoggerService.warn).toHaveBeenCalledWith(
        expect.stringContaining('without resolvable userId'),
        expect.objectContaining({ clientAddress: '203.0.113.7' }),
      );
    });

    it('writes one line, not two, for a rejected token', async () => {
      verifyMock.mockRejectedValueOnce(
        Object.assign(new Error('expired'), { code: 'ERR_JWT_EXPIRED' }),
      );
      const socket = createMockSocket({
        handshake: handshake({
          address: '203.0.113.8',
          auth: { token: 'bad.token.here' },
          headers: {},
          query: {},
        }),
        id: 'socket-token',
      });

      await gateway.handleConnection(socket as Socket);

      expect(mockLoggerService.warn).toHaveBeenCalledTimes(1);
    });

    it('refuses connections beyond the cap for one address', async () => {
      verifyMock.mockResolvedValue({ organizationId: 'org-1', sub: 'user-1' });
      const sockets = Array.from({ length: 251 }, (_, index) =>
        createMockSocket({
          handshake: handshake({
            address: '203.0.113.9',
            auth: { token: 'good.token' },
            headers: {},
            query: {},
          }),
          id: `open-${index}`,
        }),
      );

      for (const socket of sockets) {
        await gateway.handleConnection(socket as Socket);
      }

      expect(sockets[249]?.disconnect).not.toHaveBeenCalled();
      expect(sockets[250]?.disconnect).toHaveBeenCalledWith(true);

      gateway.handleDisconnect(sockets[0] as Socket);
      const retry = createMockSocket({
        handshake: handshake({
          address: '203.0.113.9',
          auth: { token: 'good.token' },
          headers: {},
          query: {},
        }),
        id: 'retry',
      });
      await gateway.handleConnection(retry as Socket);
      expect(retry.disconnect).not.toHaveBeenCalled();
    });
  });

  it('should handle disconnect of unknown client without throwing', () => {
    const socket = createMockSocket({ id: 'missing-socket' });

    expect(() => gateway.handleDisconnect(socket as Socket)).not.toThrow();
  });

  it('stops authorizing events after the socket disconnects', async () => {
    mockConfigService.get.mockReturnValue('http://localhost:3010');
    verifyMock.mockResolvedValue({
      organizationId: 'org-a',
      sub: 'user-a',
    });
    const socket = createMockSocket({
      handshake: handshake({
        auth: { token: 'token-a' },
        headers: {},
        query: {},
      }),
    });

    await gateway.handleConnection(socket as Socket);
    gateway.handleDisconnect(socket as Socket);

    await expect(
      gateway.handleIngredientUpdate(
        { ingredientId: 'ing-1' },
        socket as Socket,
      ),
    ).resolves.toEqual({ error: 'Unauthorized' });
    expect(gateway.getConnectionStatus()).toEqual({
      totalClients: 0,
      totalUsers: 0,
      users: [],
    });
  });
});

interface RecordedEmit {
  event: string;
  payload: unknown;
  room: string | string[] | undefined;
}

describe('WebSocketGateway redis message dispatch', () => {
  const USER_ID = 'aaaaaaaa-0000-0000-0000-000000000001';
  const USER_ROOM = `user:${USER_ID}`;

  let gateway: WebSocketGateway;
  let roomEmit: ReturnType<
    typeof vi.fn<(event: string, payload: unknown) => void>
  >;
  let serverTo: ReturnType<typeof vi.fn>;
  let serverEmit: ReturnType<typeof vi.fn>;
  let localEmits: RecordedEmit[];
  let clusterEmits: RecordedEmit[];
  let dispatch: (channel: string, message: string) => void;

  const mockRedisService: Mocked<
    Pick<RedisService, 'on' | 'subscribe' | 'unsubscribe' | 'publish'>
  > = {
    on: vi.fn(),
    publish: vi.fn(),
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
  };

  const mockLoggerService = createMockLogger();

  const mockConfigService = {
    get: vi.fn<(key: string) => string | undefined>(),
  };

  const createVerifiedSocket = (id: string): Partial<Socket> => ({
    disconnect: vi.fn(),
    emit: vi.fn(),
    handshake: handshake({
      auth: { token: 'header.payload.signature' },
      headers: {},
      query: {},
    }),
    id,
    join: vi.fn().mockResolvedValue(undefined),
    leave: vi.fn().mockResolvedValue(undefined),
  });

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    roomEmit = vi.fn<(event: string, payload: unknown) => void>();
    localEmits = [];
    clusterEmits = [];
    serverTo = vi.fn((room: string | string[]) => ({
      emit: (event: string, payload: unknown) => {
        roomEmit(event, payload);
        localEmits.push({ event, payload, room });
      },
    }));
    serverEmit = vi.fn();
    const server = {
      // `local` skips the Redis adapter relay; `to`/`emit` fan out cluster-wide.
      emit: (event: string, payload: unknown) => {
        clusterEmits.push({ event, payload, room: undefined });
      },
      local: { emit: serverEmit, to: serverTo },
      sockets: {
        adapter: {
          rooms: new Map<string, Set<string>>([
            [USER_ROOM, new Set(['socket-1'])],
          ]),
        },
      },
      to: (room: string | string[]) => ({
        emit: (event: string, payload: unknown) => {
          clusterEmits.push({ event, payload, room });
        },
      }),
    } as unknown as Server;

    gateway = new WebSocketGateway(
      mockConfigService,
      mockRedisService as unknown as RedisService,
      mockLoggerService,
    );
    gateway.afterInit(server);
    vi.advanceTimersByTime(100);

    const messageCall = mockRedisService.on.mock.calls.find(
      ([event]) => event === 'message',
    );
    dispatch = messageCall?.[1] as unknown as (
      channel: string,
      message: string,
    ) => void;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('registers the redis message handler', () => {
    expect(dispatch).toBeTypeOf('function');
  });

  it('logs parse failures for malformed redis payloads', () => {
    dispatch('agent-chat', '{not-json');

    expect(mockLoggerService.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to parse Redis message'),
      expect.anything(),
      expect.any(Object),
    );
  });

  it('warns on unknown channels', () => {
    dispatch('bogus-channel', JSON.stringify({}));

    expect(mockLoggerService.warn).toHaveBeenCalledWith(
      'Unknown channel: bogus-channel',
    );
  });

  it('routes agent-chat events to the user room', () => {
    dispatch(
      'agent-chat',
      JSON.stringify({
        data: { threadId: 'thread-1', userId: USER_ID },
        type: 'agent-message',
      }),
    );

    expect(serverTo).toHaveBeenCalledWith(USER_ROOM);
    expect(roomEmit).toHaveBeenCalledWith('agent-message', {
      threadId: 'thread-1',
      userId: USER_ID,
    });
  });

  it('forwards the full turn accepted envelope to the user room through generic dispatch', () => {
    const data = {
      acceptedAt: '2026-09-24T10:00:00.000Z',
      clientRequestId: 'request-1',
      organizationId: 'org-1',
      runId: 'run-1',
      threadId: 'thread-1',
      userId: USER_ID,
    };
    dispatch(
      'agent-chat',
      JSON.stringify({ data, type: 'agent:turn_accepted' }),
    );
    expect(serverTo).toHaveBeenCalledExactlyOnceWith(USER_ROOM);
    expect(roomEmit).toHaveBeenCalledExactlyOnceWith(
      'agent:turn_accepted',
      data,
    );
  });

  it('ignores agent-chat events without a userId', () => {
    dispatch(
      'agent-chat',
      JSON.stringify({ data: { threadId: 'thread-1' }, type: 'agent-message' }),
    );

    expect(serverTo).not.toHaveBeenCalled();
  });

  it('emits video progress on both the path and channel events', () => {
    dispatch(
      'video-progress',
      JSON.stringify({
        path: '/videos/v1/progress',
        progress: 42,
        userId: USER_ID,
      }),
    );

    expect(serverTo).toHaveBeenCalledWith(USER_ROOM);
    expect(roomEmit).toHaveBeenCalledWith(
      '/videos/v1/progress',
      expect.objectContaining({ progress: 42, status: 'processing' }),
    );
    expect(roomEmit).toHaveBeenCalledWith(
      'video-progress',
      expect.objectContaining({ progress: 42, status: 'processing' }),
    );
  });

  it('emits video completion to an explicit room override', () => {
    dispatch(
      'video-complete',
      JSON.stringify({
        path: '/videos/v1/complete',
        result: { url: 'https://cdn.example/video.mp4' },
        room: 'custom-room',
        userId: USER_ID,
      }),
    );

    expect(serverTo).toHaveBeenCalledWith('custom-room');
    expect(roomEmit).toHaveBeenCalledWith(
      '/videos/v1/complete',
      expect.objectContaining({ status: 'completed' }),
    );
    expect(roomEmit).toHaveBeenCalledWith(
      'video-complete',
      expect.objectContaining({ status: 'completed' }),
    );
  });

  it('emits media failures on both the path and channel events', () => {
    dispatch(
      'media-failed',
      JSON.stringify({
        error: 'render exploded',
        path: '/videos/v1/failed',
        userId: USER_ID,
      }),
    );

    expect(roomEmit).toHaveBeenCalledWith(
      '/videos/v1/failed',
      expect.objectContaining({ error: 'render exploded', status: 'failed' }),
    );
    expect(roomEmit).toHaveBeenCalledWith(
      'media-failed',
      expect.objectContaining({ error: 'render exploded', status: 'failed' }),
    );
    expect(mockLoggerService.error).not.toHaveBeenCalled();
  });

  it('reports a socket dispatch failure without logging the media error or destination', () => {
    roomEmit.mockImplementationOnce(() => {
      throw new Error('Socket adapter cannot reach the room');
    });

    dispatch(
      'media-failed',
      JSON.stringify({
        error: 'render exploded',
        path: '/videos/v1/failed',
        userId: USER_ID,
      }),
    );

    expect(mockLoggerService.error).toHaveBeenCalledExactlyOnceWith(
      'WebSocket media failure notification dispatch failed',
      undefined,
      { service: 'WebSocketGateway' },
    );
  });

  it('tells each inbox recipient to re-read the bell, never the organization room', () => {
    dispatch(
      'notification-inbox',
      JSON.stringify({ organizationId: 'org-1', userIds: [USER_ID] }),
    );

    expect(serverTo).toHaveBeenCalledTimes(1);
    expect(serverTo).toHaveBeenCalledWith(USER_ROOM);
    expect(roomEmit).toHaveBeenCalledWith('notification-inbox', {
      organizationId: 'org-1',
    });
  });

  it('routes ingredient status updates', () => {
    dispatch(
      'ingredient-status',
      JSON.stringify({
        ingredientId: 'ing-1',
        metadata: { source: 'test' },
        status: 'READY',
        userId: USER_ID,
      }),
    );

    expect(serverTo).toHaveBeenCalledWith(USER_ROOM);
    expect(roomEmit).toHaveBeenCalledWith(
      '/ingredients/ing-1/status',
      expect.objectContaining({ ingredientId: 'ing-1', status: 'READY' }),
    );
  });

  it('routes post status updates', () => {
    dispatch(
      'post-status',
      JSON.stringify({
        postId: 'post-1',
        status: 'published',
        userId: USER_ID,
      }),
    );

    expect(roomEmit).toHaveBeenCalledWith(
      '/posts/post-1/status',
      expect.objectContaining({ postId: 'post-1', status: 'published' }),
    );
  });

  it('routes training status updates', () => {
    dispatch(
      'training-status',
      JSON.stringify({
        progress: 80,
        status: 'PROCESSING',
        trainingId: 'train-1',
        userId: USER_ID,
      }),
    );

    expect(roomEmit).toHaveBeenCalledWith(
      '/trainings/train-1/status',
      expect.objectContaining({ progress: 80, trainingId: 'train-1' }),
    );
  });

  it('routes file processing updates', () => {
    dispatch(
      'file-processing',
      JSON.stringify({
        ingredientId: 'ing-1',
        jobId: 'job-1',
        progress: 10,
        status: 'processing',
        type: 'thumbnail',
        userId: USER_ID,
      }),
    );

    expect(roomEmit).toHaveBeenCalledWith(
      '/files/ing-1/thumbnail',
      expect.objectContaining({ jobId: 'job-1', type: 'thumbnail' }),
    );
  });

  it('routes asset status updates', () => {
    dispatch(
      'asset-status',
      JSON.stringify({
        assetId: 'asset-1',
        status: 'READY',
        userId: USER_ID,
      }),
    );

    expect(roomEmit).toHaveBeenCalledWith(
      'asset-status',
      expect.objectContaining({ assetId: 'asset-1', status: 'READY' }),
    );
  });

  it('routes article status updates', () => {
    dispatch(
      'article-status',
      JSON.stringify({
        articleId: 'article-1',
        status: 'PUBLISHED',
        userId: USER_ID,
      }),
    );

    expect(roomEmit).toHaveBeenCalledWith(
      'article-status',
      expect.objectContaining({ articleId: 'article-1', status: 'PUBLISHED' }),
    );
  });

  it('routes background task updates to the target room', () => {
    dispatch(
      'background-task-update',
      JSON.stringify({
        room: 'task-room',
        status: 'running',
        userId: USER_ID,
      }),
    );

    expect(serverTo).toHaveBeenCalledWith('task-room');
    expect(roomEmit).toHaveBeenCalledWith(
      'background-task-update',
      expect.objectContaining({ status: 'running' }),
    );
  });

  it('routes generic events to the room named by their target', () => {
    dispatch(
      'scoped-events',
      JSON.stringify({
        data: { userId: 'someone-else', value: 1 },
        path: '/generic/path',
        room: 'org-org-1',
      }),
    );

    expect(serverTo.mock.calls).toEqual([['org-org-1']]);
    expect(roomEmit).toHaveBeenCalledWith(
      '/generic/path',
      expect.objectContaining({ value: 1 }),
    );
  });

  it.each([
    ['a payload without a target', { data: null, path: '/generic/path' }],
    [
      'a target named only inside the payload',
      { data: { room: 'room-1', userId: USER_ID }, path: '/generic/path' },
    ],
    ['an empty target', { data: {}, path: '/generic/path', room: '' }],
  ])('drops and error-logs generic events with %s', (_label, message) => {
    dispatch('scoped-events', JSON.stringify(message));

    expect(localEmits).toEqual([]);
    expect(clusterEmits).toEqual([]);
    expect(serverEmit).not.toHaveBeenCalled();
    expect(mockLoggerService.error).toHaveBeenCalledWith(
      expect.stringContaining('/generic/path'),
    );
  });

  it('emits directly to users and organizations when the server is ready', () => {
    gateway.emitToUser(USER_ID, 'direct-event', { value: 1 });
    gateway.emitToOrganization('org-1', 'org-event', { value: 2 });

    expect(clusterEmits).toEqual([
      { event: 'direct-event', payload: { value: 1 }, room: USER_ROOM },
      { event: 'org-event', payload: { value: 2 }, room: 'org-org-1' },
    ]);
    expect(localEmits).toEqual([]);
  });

  it.each([
    ['notification-inbox', { organizationId: 'org-1', userIds: [USER_ID] }],
    ['asset-status', { assetId: 'a1', status: 'ready', userId: USER_ID }],
    [
      'agent-chat',
      {
        data: { threadId: 't1', userId: USER_ID },
        type: 'agent-message',
      },
    ],
  ])(
    'delivers pub/sub %s events to local sockets only, never cluster-wide',
    (channel, payload) => {
      dispatch(channel, JSON.stringify(payload));

      expect(localEmits.map((emit) => emit.room)).toEqual([USER_ROOM]);
      expect(clusterEmits).toEqual([]);
    },
  );

  it('tracks connections and cleans up on disconnect', async () => {
    mockConfigService.get.mockReturnValue('http://localhost:3010');
    verifyMock.mockResolvedValue({ organizationId: 'org-1', sub: USER_ID });

    const first = createVerifiedSocket('socket-1');
    const second = createVerifiedSocket('socket-2');
    await gateway.handleConnection(first as Socket);
    await gateway.handleConnection(second as Socket);

    expect(gateway.getConnectionStatus()).toEqual({
      totalClients: 2,
      totalUsers: 1,
      users: [{ connections: 2, userId: USER_ID }],
    });

    gateway.handleDisconnect(first as Socket);

    expect(gateway.getConnectionStatus()).toEqual({
      totalClients: 1,
      totalUsers: 1,
      users: [{ connections: 1, userId: USER_ID }],
    });

    gateway.handleDisconnect(second as Socket);

    expect(gateway.getConnectionStatus()).toEqual({
      totalClients: 0,
      totalUsers: 0,
      users: [],
    });
  });

  it('publishes client messages back to the api over redis', async () => {
    mockConfigService.get.mockReturnValue('http://localhost:3010');
    verifyMock.mockResolvedValue({ organizationId: 'org-1', sub: USER_ID });
    mockRedisService.publish.mockResolvedValue(undefined);

    const socket = createVerifiedSocket('socket-1');
    await gateway.handleConnection(socket as Socket);

    await expect(
      gateway.handleIngredientUpdate(
        { data: {}, ingredientId: 'ing-1' },
        socket as Socket,
      ),
    ).resolves.toEqual({ message: 'Request sent', success: true });
    expect(mockRedisService.publish).toHaveBeenCalledWith(
      'api:ingredient:update',
      expect.objectContaining({ socketId: 'socket-1', userId: USER_ID }),
    );

    await expect(
      gateway.handlePostUpdate(
        { data: {}, postId: 'post-1' },
        socket as Socket,
      ),
    ).resolves.toEqual({ message: 'Request sent', success: true });
    expect(mockRedisService.publish).toHaveBeenCalledWith(
      'api:post:update',
      expect.objectContaining({ socketId: 'socket-1' }),
    );

    await expect(
      gateway.handleVoteCreate(
        { targetId: 'post-1', value: 1 },
        socket as Socket,
      ),
    ).resolves.toEqual({ message: 'Request sent', success: true });
    expect(mockRedisService.publish).toHaveBeenCalledWith(
      'api:vote:create',
      expect.objectContaining({ socketId: 'socket-1' }),
    );

    await expect(
      gateway.handleSubscriptionUpdate(
        { action: 'upgrade', subscriptionId: 'sub-1' },
        socket as Socket,
      ),
    ).resolves.toEqual({ message: 'Request sent', success: true });
    expect(mockRedisService.publish).toHaveBeenCalledWith(
      'api:subscription:update',
      expect.objectContaining({
        organizationId: 'org-1',
        socketId: 'socket-1',
        userId: USER_ID,
      }),
    );
  });

  it('rejects client messages from unauthenticated sockets', async () => {
    const socket = createVerifiedSocket('unknown-socket');

    await expect(
      gateway.handleIngredientUpdate({}, socket as Socket),
    ).resolves.toEqual({ error: 'Unauthorized' });
    await expect(
      gateway.handlePostUpdate({}, socket as Socket),
    ).resolves.toEqual({ error: 'Unauthorized' });
    await expect(
      gateway.handleVoteCreate({}, socket as Socket),
    ).resolves.toEqual({ error: 'Unauthorized' });
    await expect(
      gateway.handleSubscriptionUpdate({}, socket as Socket),
    ).resolves.toEqual({ error: 'Unauthorized' });
    expect(mockRedisService.publish).not.toHaveBeenCalled();
  });
});

describe('WebSocketGateway generic event isolation', () => {
  interface RoomSocket {
    readonly received: string[];
    readonly socket: Partial<Socket>;
  }

  const rooms = new Map<string, Set<RoomSocket>>();
  const sockets: RoomSocket[] = [];
  const mockRedisService: Mocked<
    Pick<RedisService, 'on' | 'subscribe' | 'unsubscribe' | 'publish'>
  > = {
    on: vi.fn(),
    publish: vi.fn(),
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
  };

  let dispatch: (channel: string, message: string) => void;
  let firstOrganization: RoomSocket;
  let secondOrganization: RoomSocket;

  /** Delivers like socket.io: to a room's members, or to every socket. */
  const server = {
    local: {
      emit: (event: string) => {
        for (const member of sockets) member.received.push(event);
      },
      to: (room: string) => ({
        emit: (event: string) => {
          for (const member of rooms.get(room) ?? []) {
            member.received.push(event);
          }
        },
      }),
    },
    to: () => ({ emit: vi.fn() }),
  } as unknown as Server;

  const connect = async (
    gateway: WebSocketGateway,
    userId: string,
    organizationId: string,
  ): Promise<RoomSocket> => {
    const member: RoomSocket = { received: [], socket: {} };
    Object.assign(member.socket, {
      disconnect: vi.fn(),
      emit: vi.fn(),
      handshake: handshake({ auth: { token: 'header.payload.signature' } }),
      id: `socket-${userId}`,
      join: async (room: string) => {
        rooms.set(room, (rooms.get(room) ?? new Set()).add(member));
      },
    });
    verifyMock.mockResolvedValueOnce({ organizationId, sub: userId });
    await gateway.handleConnection(member.socket as Socket);
    sockets.push(member);
    return member;
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    rooms.clear();
    sockets.length = 0;

    const gateway = new WebSocketGateway(
      { get: () => 'http://localhost:3010' },
      mockRedisService as unknown as RedisService,
      createMockLogger(),
    );
    gateway.afterInit(server);
    vi.advanceTimersByTime(100);
    dispatch = mockRedisService.on.mock.calls.find(
      ([event]) => event === 'message',
    )?.[1] as unknown as (channel: string, message: string) => void;

    firstOrganization = await connect(gateway, 'user-a', 'org-a');
    secondOrganization = await connect(gateway, 'user-b', 'org-b');
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    ['organization', 'org-org-a'],
    ['user', 'user:user-a'],
  ])(
    'delivers a %s event to that target and nothing to another organization',
    (_label, room) => {
      dispatch(
        'scoped-events',
        JSON.stringify({ data: { balance: 5 }, path: '/credits/org-a', room }),
      );

      expect(firstOrganization.received).toEqual(['/credits/org-a']);
      expect(secondOrganization.received).toEqual([]);
    },
  );

  it('delivers an event without a target to no socket at all', () => {
    dispatch(
      'scoped-events',
      JSON.stringify({ data: { balance: 5 }, path: '/credits/org-a' }),
    );

    expect(firstOrganization.received).toEqual([]);
    expect(secondOrganization.received).toEqual([]);
  });
});

describe('WebSocketGateway with an unready server', () => {
  const mockRedisService: Mocked<
    Pick<RedisService, 'on' | 'subscribe' | 'unsubscribe' | 'publish'>
  > = {
    on: vi.fn(),
    publish: vi.fn(),
    subscribe: vi.fn(),
    unsubscribe: vi.fn(),
  };

  const mockLoggerService = createMockLogger();

  const mockConfigService = {
    get: vi.fn<(key: string) => string | undefined>(),
  };

  let gateway: WebSocketGateway;
  let dispatch: (channel: string, message: string) => void;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();

    gateway = new WebSocketGateway(
      mockConfigService,
      mockRedisService as unknown as RedisService,
      mockLoggerService,
    );
    // A server without a `to` method never becomes operational.
    gateway.afterInit({} as unknown as Server);
    vi.advanceTimersByTime(100);

    const messageCall = mockRedisService.on.mock.calls.find(
      ([event]) => event === 'message',
    );
    dispatch = messageCall?.[1] as unknown as (
      channel: string,
      message: string,
    ) => void;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it.each([
    ['agent-chat', { data: { userId: 'u1' }, type: 't' }],
    ['video-progress', { path: '/p', progress: 1, userId: 'u1' }],
    ['video-complete', { path: '/p', result: {}, userId: 'u1' }],
    ['media-failed', { error: 'x', path: '/p', userId: 'u1' }],
    ['notification-inbox', { organizationId: 'o1', userIds: ['u1'] }],
    ['ingredient-status', { ingredientId: 'i', status: 's', userId: 'u1' }],
    ['post-status', { postId: 'p', status: 's', userId: 'u1' }],
    ['training-status', { status: 's', trainingId: 't', userId: 'u1' }],
    [
      'file-processing',
      { ingredientId: 'i', jobId: 'j', status: 's', type: 't', userId: 'u1' },
    ],
    ['asset-status', { assetId: 'a', status: 's', userId: 'u1' }],
    ['article-status', { articleId: 'a', status: 's', userId: 'u1' }],
    ['background-task-update', { status: 's', userId: 'u1' }],
    ['scoped-events', { data: {}, path: '/p', room: 'org-o1' }],
  ])('skips %s events while the server is not ready', (channel, payload) => {
    dispatch(channel, JSON.stringify(payload));

    expect(mockLoggerService.warn).toHaveBeenCalledWith(
      expect.stringContaining('WebSocket server not initialized'),
      expect.any(Object),
    );
  });

  it('skips direct emits while the server is not ready', () => {
    gateway.emitToUser('u1', 'event', {});
    gateway.emitToOrganization('org-1', 'event', {});

    expect(mockLoggerService.warn).toHaveBeenCalledWith(
      'WebSocket server not ready, skipping emitToUser',
      expect.any(Object),
    );
    expect(mockLoggerService.warn).toHaveBeenCalledWith(
      'WebSocket server not ready, skipping emitToOrganization',
      expect.any(Object),
    );
  });
});
