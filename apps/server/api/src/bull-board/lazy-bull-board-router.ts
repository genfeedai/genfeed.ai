import type { ConnectionOptions, Queue } from 'bullmq';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type Redis from 'ioredis';
import type { RedisOptions } from 'ioredis';

interface LazyBullBoardOptions {
  /** Mount path of the board; Bull Board builds its links from it. */
  basePath: string;
  connection: ConnectionOptions;
  queueNames: readonly string[];
}

export type LazyBullBoardRouter = RequestHandler & {
  close: () => Promise<void>;
};

function isRedisClient(connection: ConnectionOptions): connection is Redis {
  return (
    typeof connection === 'object' &&
    connection !== null &&
    typeof (connection as { quit?: unknown }).quit === 'function'
  );
}

/**
 * Express handler for Bull Board that builds the board on its first request.
 *
 * The board needs Bull Board's packages (about 4 MB of live heap) and one
 * `Queue` per queue name. All queues share a single lazy `ioredis` connection
 * instead of opening one TCP socket per queue, and `close()` tears down every
 * queue plus that shared connection on shutdown. A build that fails cleans up
 * any partial resources and is not kept, so the next request tries again.
 */
export function createLazyBullBoardRouter(
  options: LazyBullBoardOptions,
): LazyBullBoardRouter {
  let building: Promise<RequestHandler> | undefined;
  let activeQueues: Queue[] = [];
  let ownedConnection: Redis | undefined;

  const cleanupResources = async (
    queues: Queue[],
    connection: Redis | undefined,
  ): Promise<void> => {
    await Promise.allSettled(queues.map((queue) => queue.close?.()));
    if (connection) {
      await connection.quit().catch(() => {
        connection.disconnect();
      });
    }
  };

  const build = async (): Promise<RequestHandler> => {
    const [
      { createBullBoard },
      { BullMQAdapter },
      { ExpressAdapter },
      bullmq,
      ioredis,
    ] = await Promise.all([
      import('@bull-board/api'),
      import('@bull-board/api/bullMQAdapter'),
      import('@bull-board/express'),
      import('bullmq'),
      import('ioredis'),
    ]);

    let sharedConnection: Redis;
    let createdOwnedConnection: Redis | undefined;
    if (isRedisClient(options.connection)) {
      sharedConnection = options.connection;
    } else {
      const RedisCtor = ioredis.default;
      sharedConnection = new RedisCtor({
        ...(options.connection as RedisOptions),
        maxRetriesPerRequest: null,
      });
      createdOwnedConnection = sharedConnection;
    }

    const queues: Queue[] = [];
    try {
      for (const name of options.queueNames) {
        queues.push(
          new bullmq.Queue(name, {
            connection: sharedConnection as unknown as ConnectionOptions,
          }),
        );
      }

      const serverAdapter = new ExpressAdapter();
      serverAdapter.setBasePath(options.basePath);
      createBullBoard({
        queues: queues.map((queue) => new BullMQAdapter(queue)),
        serverAdapter,
      });
      activeQueues = queues;
      ownedConnection = createdOwnedConnection;
      return serverAdapter.getRouter();
    } catch (error: unknown) {
      await cleanupResources(queues, createdOwnedConnection);
      throw error;
    }
  };

  const handler = ((req: Request, res: Response, next: NextFunction): void => {
    building ??= build();
    building.then(
      (router) => router(req, res, next),
      (error: unknown) => {
        building = undefined;
        next(error);
      },
    );
  }) as LazyBullBoardRouter;

  handler.close = async (): Promise<void> => {
    if (building) {
      await building.catch(() => undefined);
    }
    const queuesToClose = activeQueues;
    const connectionToClose = ownedConnection;
    activeQueues = [];
    ownedConnection = undefined;
    building = undefined;
    await cleanupResources(queuesToClose, connectionToClose);
  };

  return handler;
}
