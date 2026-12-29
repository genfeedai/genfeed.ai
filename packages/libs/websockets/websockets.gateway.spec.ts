import { EventEmitter } from 'node:events';
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { RedisService } from '@libs/redis/redis.service';
import { MAX_CONNECTIONS_PER_ADDRESS } from '@libs/websockets/connection-guard';
import { WebSocketGateway } from '@libs/websockets/websockets.gateway';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { Server } from 'socket.io';
import { type Socket as ClientSocket, io as connect } from 'socket.io-client';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

/** Delivers a message only on a channel the service subscribed to, as Redis does. */
class Broker extends EventEmitter {
  private readonly channels = new Set<string>();

  subscribe(channel: string) {
    this.channels.add(channel);
  }

  publish(channel: string, message: unknown) {
    const text =
      typeof message === 'string' ? message : JSON.stringify(message);
    if (this.channels.has(channel)) this.emit('message', channel, text);
  }
}

interface Client {
  isAccepted: boolean;
  received: [event: string, payload: unknown][];
  socket: ClientSocket;
}

type KeyPair = Awaited<ReturnType<typeof generateKeyPair>>;

let lines: { args: unknown[]; level: string }[];
let signingKeys: KeyPair;
let strangerKeys: KeyPair;
let httpServer: HttpServer;
let ioServer: Server;
let url: string;
let broker: Broker;
let config: Record<string, string>;
let clients: Client[];
/** Packets the Redis adapter would pass on to the other instances. */
let relayed: unknown[];

const TIMESTAMP = expect.stringMatching(/^\d{4}-\d{2}-\d{2}T/);

function createLogger() {
  const write =
    (level: string) =>
    (...args: unknown[]) => {
      lines.push({ args, level });
    };
  return createMockLogger({
    debug: write('debug'),
    error: write('error'),
    log: write('log'),
    warn: write('warn'),
  });
}

const linesAt = (level: string) => lines.filter((line) => line.level === level);

async function signToken(
  claims: { organizationId?: string; sub?: string },
  { expiresAt = '5m', issuer = url, keys = signingKeys } = {},
): Promise<string> {
  return new SignJWT(claims)
    .setProtectedHeader({ alg: 'EdDSA', kid: 'key-1' })
    .setIssuer(issuer)
    .setAudience(issuer)
    .setExpirationTime(expiresAt)
    .sign(keys.privateKey);
}

/** Opens a socket and waits until the gateway has accepted or refused it. */
async function open(options: Parameters<typeof connect>[1]): Promise<Client> {
  const socket = connect(url, {
    forceNew: true,
    reconnection: false,
    transports: ['websocket'],
    ...options,
  });
  const client: Client = { isAccepted: false, received: [], socket };
  clients.push(client);
  socket.onAny((event: string, payload: unknown) => {
    if (event !== 'delivered') client.received.push([event, payload]);
  });
  client.isAccepted = await new Promise<boolean>((resolve, reject) => {
    socket.once('connected', () => resolve(true));
    socket.once('disconnect', () => resolve(false));
    socket.once('connect_error', reject);
  });
  return client;
}

/** Signs a member in and forgets the greeting. */
async function signIn(userId: string, organizationId?: string) {
  const token = await signToken({ organizationId, sub: userId });
  const client = await open({ auth: { token } });
  expect(client.isAccepted).toBe(true);
  client.received.length = 0;
  return client;
}

/** Publishes, then waits for a last packet that arrives after all others. */
async function publish(channel: string, message: unknown) {
  broker.publish(channel, message);
  const arrived = clients
    .filter(({ socket }) => socket.connected)
    .map(
      ({ socket }) =>
        new Promise<void>((resolve) => socket.once('delivered', resolve)),
    );
  ioServer.local.emit('delivered');
  await Promise.all(arrived);
}

beforeAll(async () => {
  signingKeys = await generateKeyPair('EdDSA', { extractable: true });
  strangerKeys = await generateKeyPair('EdDSA', { extractable: true });
});

beforeEach(async () => {
  lines = [];
  clients = [];
  relayed = [];
  broker = new Broker();

  const jwk = await exportJWK(signingKeys.publicKey);
  httpServer = createServer((request, response) => {
    const isJwks = request.url === '/v1/auth/jwks';
    response.writeHead(isJwks ? 200 : 404, {
      'content-type': 'application/json',
    });
    response.end(
      JSON.stringify(
        isJwks ? { keys: [{ ...jwk, alg: 'EdDSA', kid: 'key-1' }] } : {},
      ),
    );
  });
  ioServer = new Server(httpServer);
  await new Promise<void>((resolve) =>
    httpServer.listen(0, '127.0.0.1', () => resolve()),
  );
  url = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`;
  config = { BETTER_AUTH_URL: url };

  const { adapter } = ioServer.of('/');
  const broadcast = adapter.broadcast.bind(adapter);
  vi.spyOn(adapter, 'broadcast').mockImplementation((packet, options) => {
    if (!options.flags?.local) relayed.push(packet.data);
    broadcast(packet, options);
  });

  const gateway = new WebSocketGateway(
    { get: (key) => config[key] },
    broker as unknown as RedisService,
    createLogger(),
  );
  ioServer.on('connection', (socket) => {
    socket.on('disconnect', () => gateway.handleDisconnect(socket));
    void gateway.handleConnection(socket);
  });
  gateway.afterInit(ioServer);
  await vi.waitFor(() => expect(broker.listenerCount('message')).toBe(1));
});

afterEach(async () => {
  for (const { socket } of clients) socket.close();
  await ioServer.close();
  vi.restoreAllMocks();
});

describe('WebSocketGateway sign-in', () => {
  it('accepts a signed token and says who is connected', async () => {
    const token = await signToken({ organizationId: 'org-a', sub: 'user-a' });
    const client = await open({ auth: { token } });

    expect(client.received).toEqual([
      [
        'connected',
        {
          organizationId: 'org-a',
          socketId: client.socket.id,
          userId: 'user-a',
        },
      ],
    ]);
  });

  it('trusts the signed identity, never the one in the address', async () => {
    const token = await signToken({ sub: 'user-a' });
    const client = await open({
      auth: { token },
      query: { organizationId: 'org-b', userId: 'user-b' },
    });

    expect(client.received).toEqual([
      ['connected', { socketId: client.socket.id, userId: 'user-a' }],
    ]);
    client.received.length = 0;
    await publish('scoped-events', { data: {}, path: '/b', room: 'org-org-b' });
    await publish('asset-status', { assetId: '1', userId: 'user-b' });
    expect(client.received).toEqual([]);
  });

  it('finds the signing keys at API_BASE_URL when BETTER_AUTH_URL is unset', async () => {
    config = { API_BASE_URL: url };
    const token = await signToken({ sub: 'user-a' });

    expect((await open({ auth: { token } })).isAccepted).toBe(true);
  });

  it('refuses a client that only claims an identity', async () => {
    const client = await open({
      query: { organizationId: 'org-a', userId: 'user-a' },
    });

    expect(client).toMatchObject({ isAccepted: false, received: [] });
  });

  it('refuses expired, foreign, unsigned and subjectless tokens', async () => {
    const claims = { organizationId: 'org-a', sub: 'user-a' };
    const tokens = [
      await signToken(claims, { expiresAt: '-1m' }),
      await signToken(claims, { keys: strangerKeys }),
      await signToken(claims, { issuer: 'https://elsewhere.example' }),
      await signToken({ organizationId: 'org-a' }),
      'bad.token.here',
    ];

    for (const token of tokens) {
      const client = await open({ auth: { token } });
      expect(client).toMatchObject({ isAccepted: false, received: [] });
    }
  });

  it('names why a token was refused, without the token or its owner', async () => {
    const token = await signToken(
      { sub: 'must-not-be-logged' },
      { expiresAt: '-1m' },
    );
    await open({ auth: { token } });

    expect(linesAt('warn')).toHaveLength(1);
    expect(linesAt('warn')[0]?.args[1]).toMatchObject({
      errorCode: 'ERR_JWT_EXPIRED',
      errorName: 'JWTExpired',
    });
    const text = JSON.stringify(lines);
    expect(text).not.toContain('must-not-be-logged');
    expect(text).not.toContain(token);
  });

  describe('with an Authorization header', () => {
    const openWith = (authorization: string, auth = {}) =>
      open({ auth, extraHeaders: { authorization } });

    it('accepts a token sent as Bearer', async () => {
      const token = await signToken({ sub: 'user-a' });

      expect((await openWith(`Bearer ${token}`)).isAccepted).toBe(true);
    });

    // #5206: the last word of the header used to be taken as the token.
    it.each(['Bearer junk TOKEN', 'Basic TOKEN', 'Bearer'])(
      'finds no token in "%s"',
      async (header) => {
        const token = await signToken({ sub: 'user-a' });

        const client = await openWith(header.replace('TOKEN', token));

        expect(client.isAccepted).toBe(false);
      },
    );

    // #5350: a broken Bearer header is a bad credential, not a missing one.
    it.each([
      ['Bearer junk token', false],
      ['Bearer', false],
      ['bearer', false],
      ['Basic proxy-credential', true],
    ])(
      'with a valid auth token, "%s" is accepted: %s',
      async (header, isAccepted) => {
        const token = await signToken({ sub: 'user-a' });

        const client = await openWith(header, { token });

        expect(client.isAccepted).toBe(isAccepted);
      },
    );
  });
});

describe('WebSocketGateway connection limits', () => {
  /** The load balancer appends the address it saw. */
  const from = (address: string) => ({
    extraHeaders: { 'x-forwarded-for': `10.0.0.1, ${address}` },
  });

  it('writes a few lines, not one each, for many refused connections', async () => {
    await Promise.all(
      Array.from({ length: 40 }, () => open(from('203.0.113.7'))),
    );

    const warnings = linesAt('warn');
    expect(warnings.length).toBeGreaterThan(0);
    expect(warnings.length).toBeLessThanOrEqual(3);
    expect(warnings[0]?.args[1]).toMatchObject({
      clientAddress: '203.0.113.7',
    });
  });

  it('refuses one address beyond its cap until a socket closes', async () => {
    const auth = { token: await signToken({ sub: 'user-a' }) };
    const isAccepted = async (address: string) =>
      (await open({ auth, ...from(address) })).isAccepted;
    // In groups: the listen queue of a machine can be shorter than the cap.
    const atCap: Client[] = [];
    while (atCap.length < MAX_CONNECTIONS_PER_ADDRESS) {
      const size = Math.min(50, MAX_CONNECTIONS_PER_ADDRESS - atCap.length);
      atCap.push(
        ...(await Promise.all(
          Array.from({ length: size }, () =>
            open({ auth, ...from('203.0.113.9') }),
          ),
        )),
      );
    }
    expect(atCap.every((client) => client.isAccepted)).toBe(true);

    expect(await isAccepted('203.0.113.9')).toBe(false);
    expect(await isAccepted('203.0.113.10')).toBe(true);
    // The refused socket is never recorded as a connected member.
    expect(
      linesAt('log').filter(({ args }) =>
        String(args[0]).endsWith('connected for user user-a'),
      ),
    ).toHaveLength(MAX_CONNECTIONS_PER_ADDRESS + 1);

    atCap[0]?.socket.close();
    await vi.waitFor(async () =>
      expect(await isAccepted('203.0.113.9')).toBe(true),
    );
  });
});

describe('WebSocketGateway delivery', () => {
  const userId = 'user-a';
  const failed = { error: 'render exploded', status: 'failed' };
  const completed = { result: { url: 'video.mp4' }, status: 'completed' };
  const processing = { progress: 42, status: 'processing' };
  const accepted = {
    acceptedAt: '2026-09-24T10:00:00.000Z',
    clientRequestId: 'request-1',
    organizationId: 'org-a',
    runId: 'run-1',
    threadId: 'thread-1',
    userId,
  };
  const task = { status: 'running', taskId: 'task-1', userId };

  /** Channel, message, and the events its user receives. */
  const PERSONAL: [string, object, [string, object][]][] = [
    [
      'video-progress',
      { path: '/videos/v1', progress: 42, userId },
      [
        ['/videos/v1', processing],
        ['video-progress', processing],
      ],
    ],
    [
      'video-complete',
      { path: '/videos/v1', result: { url: 'video.mp4' }, userId },
      [
        ['/videos/v1', completed],
        ['video-complete', completed],
      ],
    ],
    [
      'media-failed',
      { error: 'render exploded', path: '/videos/v1', userId },
      [
        ['/videos/v1', failed],
        ['media-failed', failed],
      ],
    ],
    [
      'ingredient-status',
      { ingredientId: 'i1', metadata: { a: 1 }, status: 'READY', userId },
      [
        [
          '/ingredients/i1/status',
          { ingredientId: 'i1', metadata: { a: 1 }, status: 'READY' },
        ],
      ],
    ],
    [
      'post-status',
      { metadata: { a: 1 }, postId: 'p1', status: 'published', userId },
      [
        [
          '/posts/p1/status',
          { metadata: { a: 1 }, postId: 'p1', status: 'published' },
        ],
      ],
    ],
    [
      'training-status',
      { progress: 80, status: 'PROCESSING', trainingId: 't1', userId },
      [
        [
          '/trainings/t1/status',
          { progress: 80, status: 'PROCESSING', trainingId: 't1' },
        ],
      ],
    ],
    [
      'file-processing',
      {
        ingredientId: 'i1',
        jobId: 'j1',
        progress: 10,
        status: 'processing',
        type: 'thumbnail',
        userId,
      },
      [
        [
          '/files/i1/thumbnail',
          {
            ingredientId: 'i1',
            jobId: 'j1',
            progress: 10,
            status: 'processing',
            type: 'thumbnail',
          },
        ],
      ],
    ],
    [
      'asset-status',
      { assetId: 'a1', metadata: { a: 1 }, status: 'READY', userId },
      [
        [
          'asset-status',
          { assetId: 'a1', metadata: { a: 1 }, status: 'READY' },
        ],
      ],
    ],
    [
      'article-status',
      { articleId: 'a1', metadata: { a: 1 }, status: 'PUBLISHED', userId },
      [
        [
          'article-status',
          { articleId: 'a1', metadata: { a: 1 }, status: 'PUBLISHED' },
        ],
      ],
    ],
  ];

  /** These arrive as they were published, without a time of delivery. */
  const AS_PUBLISHED: [string, object, [string, object][]][] = [
    [
      'agent-chat',
      { data: accepted, type: 'agent:turn_accepted' },
      [['agent:turn_accepted', accepted]],
    ],
    [
      'notification-inbox',
      { organizationId: 'org-a', userIds: [userId] },
      [['notification-inbox', { organizationId: 'org-a' }]],
    ],
    ['background-task-update', task, [['background-task-update', task]]],
  ];

  it.each([
    ...AS_PUBLISHED,
    ...PERSONAL.map(([channel, message, events]): (typeof PERSONAL)[number] => [
      channel,
      message,
      events.map(([event, payload]) => [
        event,
        { ...payload, timestamp: TIMESTAMP },
      ]),
    ]),
  ])(
    'brings a %s message to its user only, once',
    async (channel, message, events) => {
      const owner = await signIn(userId, 'org-a');
      const colleague = await signIn('user-c', 'org-a');

      await publish(channel, message);

      expect(owner.received).toEqual(events);
      expect(colleague.received).toEqual([]);
      // Every instance reads the message itself, so none may pass it on.
      expect(relayed).toEqual([]);
    },
  );

  it.each([
    ['video-progress', ['/v', 'video-progress']],
    ['video-complete', ['/v', 'video-complete']],
    ['media-failed', ['/v', 'media-failed']],
    ['background-task-update', ['background-task-update']],
  ])(
    'brings a %s message to the room it names instead of the user',
    async (channel, events) => {
      const owner = await signIn(userId, 'org-a');
      const other = await signIn('user-b', 'org-b');

      await publish(channel, { path: '/v', room: 'org-org-b', userId });

      expect(other.received.map(([event]) => event)).toEqual(events);
      expect(owner.received).toEqual([]);
    },
  );

  it('brings an organization or user event to that target only', async () => {
    const first = await signIn('user-a', 'org-a');
    const colleague = await signIn('user-c', 'org-a');
    const stranger = await signIn('user-b', 'org-b');
    const event = { data: { balance: 5 }, path: '/credits/org-a' };
    const delivered = ['/credits/org-a', { balance: 5, timestamp: TIMESTAMP }];

    await publish('scoped-events', { ...event, room: 'org-org-a' });
    await publish('scoped-events', { ...event, room: 'user:user-a' });

    expect(first.received).toEqual([delivered, delivered]);
    expect(colleague.received).toEqual([delivered]);
    expect(stranger.received).toEqual([]);
    expect(relayed).toEqual([]);
  });

  it('leaves out the members an organization event names', async () => {
    const first = await signIn('user-a', 'org-a');
    const colleague = await signIn('user-c', 'org-a');

    await publish('scoped-events', {
      data: {},
      exceptRooms: ['org:org-a:user:user-c'],
      path: '/posts/post-1',
      room: 'org-org-a',
    });

    expect(first.received).toHaveLength(1);
    expect(colleague.received).toEqual([]);
  });

  it.each([
    ['scoped-events', { data: null, path: '/generic' }],
    ['scoped-events', { data: { room: 'org-org-a', userId }, path: '/x' }],
    ['scoped-events', { data: {}, path: '/generic', room: '' }],
    ['agent-chat', { data: { threadId: 'thread-1' }, type: 'agent-message' }],
    ['asset-status', '{not-json'],
  ])(
    'delivers a %s message without a target to nobody: %j',
    async (channel, message) => {
      const client = await signIn(userId, 'org-a');

      await publish(channel, message);
      expect(client.received).toEqual([]);

      // The next message still arrives.
      await publish('asset-status', { assetId: 'a1', userId });
      expect(client.received).toHaveLength(1);
    },
  );

  it('logs a failed delivery without the media error or its owner', () => {
    vi.spyOn(ioServer.of('/').adapter, 'broadcast').mockImplementationOnce(
      () => {
        throw new Error('Cannot reach user:user-a');
      },
    );

    broker.publish('media-failed', {
      error: 'render exploded',
      path: '/videos/v1',
      userId,
    });

    expect(linesAt('error')).toHaveLength(1);
    expect(JSON.stringify(linesAt('error'))).not.toMatch(
      /render exploded|user-a/,
    );
  });

  it('skips messages, without an error, while there is no server', async () => {
    const early = new Broker();
    new WebSocketGateway(
      { get: () => undefined },
      early as unknown as RedisService,
      createLogger(),
    ).afterInit({} as Server);
    await vi.waitFor(() => expect(early.listenerCount('message')).toBe(1));

    for (const [channel, message] of [...PERSONAL, ...AS_PUBLISHED]) {
      early.publish(channel, message);
    }
    early.publish('scoped-events', { data: {}, path: '/p', room: 'org-org-a' });

    expect(linesAt('error')).toEqual([]);
  });
});
