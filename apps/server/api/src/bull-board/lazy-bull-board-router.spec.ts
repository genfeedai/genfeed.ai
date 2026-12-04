import { createLazyBullBoardRouter } from '@api/bull-board/lazy-bull-board-router';
import type { NextFunction, Request, Response } from 'express';

const board = vi.hoisted(() => ({
  boardsBuilt: 0,
  failNextBuild: false,
  handled: [] as string[],
  queueConnections: [] as unknown[],
  queuesClosed: [] as string[],
  queuesCreated: [] as string[],
  redisInstances: [] as Array<{
    disconnect: ReturnType<typeof vi.fn>;
    quit: ReturnType<typeof vi.fn>;
  }>,
}));

vi.mock('ioredis', () => ({
  default: class MockRedis {
    quit = vi.fn().mockResolvedValue('OK');
    disconnect = vi.fn();
    constructor() {
      board.redisInstances.push(this);
    }
  },
}));
vi.mock('@bull-board/api', () => ({
  createBullBoard: () => {
    if (board.failNextBuild) {
      board.failNextBuild = false;
      throw new Error('redis not reachable');
    }
    board.boardsBuilt += 1;
  },
}));
vi.mock('@bull-board/api/bullMQAdapter', () => ({
  BullMQAdapter: class {
    constructor(readonly queue: unknown) {}
  },
}));
vi.mock('@bull-board/express', () => ({
  ExpressAdapter: class {
    basePath = '';
    setBasePath(path: string) {
      this.basePath = path;
    }
    getRouter() {
      return (req: Request) => {
        board.handled.push(`${this.basePath}${req.url}`);
      };
    }
  },
}));
vi.mock('bullmq', () => ({
  Queue: class {
    readonly name: string;
    constructor(name: string, opts?: { connection?: unknown }) {
      this.name = name;
      board.queuesCreated.push(name);
      board.queueConnections.push(opts?.connection);
    }
    async close() {
      board.queuesClosed.push(this.name);
    }
  },
}));

function request(url: string): Request {
  return { url } as Request;
}

describe('createLazyBullBoardRouter', () => {
  beforeEach(() => {
    board.boardsBuilt = 0;
    board.failNextBuild = false;
    board.handled = [];
    board.queueConnections = [];
    board.queuesClosed = [];
    board.queuesCreated = [];
    board.redisInstances = [];
  });

  function create() {
    return createLazyBullBoardRouter({
      basePath: '/admin/queues',
      connection: {},
      queueNames: ['alpha', 'beta'],
    });
  }

  it('builds nothing until the first request', () => {
    create();

    expect(board.boardsBuilt).toBe(0);
    expect(board.queuesCreated).toEqual([]);
  });

  it('builds the board once for concurrent first requests and serves them all', async () => {
    const handler = create();
    const next = vi.fn();

    handler(request('/'), {} as Response, next);
    handler(request('/api/queues'), {} as Response, next);
    await vi.waitFor(() => expect(board.handled).toHaveLength(2));
    handler(request('/later'), {} as Response, next);
    await vi.waitFor(() => expect(board.handled).toHaveLength(3));

    expect(board.boardsBuilt).toBe(1);
    expect(board.queuesCreated).toEqual(['alpha', 'beta']);
    expect(board.handled).toEqual([
      '/admin/queues/',
      '/admin/queues/api/queues',
      '/admin/queues/later',
    ]);
    expect(next).not.toHaveBeenCalled();
  });

  it('passes a failed build to next and tries again on the next request', async () => {
    const handler = create();
    board.failNextBuild = true;
    const nextSpy = vi.fn<(error?: unknown) => void>();
    const next = nextSpy as unknown as NextFunction;

    handler(request('/'), {} as Response, next);
    await vi.waitFor(() => expect(nextSpy).toHaveBeenCalledOnce());
    expect(nextSpy.mock.calls[0][0]).toEqual(new Error('redis not reachable'));

    handler(request('/'), {} as Response, next);
    await vi.waitFor(() => expect(board.handled).toHaveLength(1));
    expect(board.boardsBuilt).toBe(1);
  });

  it('shares a single ioredis connection across all queues and closes them on shutdown', async () => {
    const handler = create();
    const next = vi.fn();

    handler(request('/'), {} as Response, next);
    await vi.waitFor(() => expect(board.handled).toHaveLength(1));

    expect(board.redisInstances).toHaveLength(1);
    expect(board.queueConnections).toHaveLength(2);
    expect(board.queueConnections[0]).toBe(board.redisInstances[0]);
    expect(board.queueConnections[1]).toBe(board.redisInstances[0]);

    await handler.close();

    expect(board.queuesClosed).toEqual(['alpha', 'beta']);
    expect(board.redisInstances[0].quit).toHaveBeenCalledOnce();
  });
});
