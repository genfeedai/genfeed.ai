import './instrument';

import { bootstrap } from '@libs/bootstrap';

bootstrap({ app: 'workers' });

import type { Server } from 'node:http';
import process from 'node:process';
import { getAppVersion } from '@libs/health/app-version.util';
import { installWideEventJobInstrumentation } from '@libs/jobs/wide-event-jobs';
import { LoggerService } from '@libs/logger/logger.service';
import { resolveServiceIdentity } from '@libs/logger/wide-event/wide-event.trace';
import { RedisService } from '@libs/redis/redis.service';
import { getErrorMessage } from '@libs/utils/error/get-error-message.util';
import { BullRegistrar } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from '@workers/app.module';
import { ConfigService } from '@workers/config/config.service';
import express, { type Request, type Response } from 'express';

interface HealthResponse {
  service: string;
  status: string;
  timestamp: string;
  version: string;
  memory?: NodeJS.MemoryUsage;
  uptime?: number;
}

function getServiceName(): string {
  return process.env.SERVICE_NAME ?? 'workers';
}

function buildHealthResponse(status: string): HealthResponse {
  return {
    service: getServiceName(),
    status,
    timestamp: new Date().toISOString(),
    version: getAppVersion(),
  };
}

/**
 * A Redis client closed for good never recovers, so this worker would run no
 * job until it restarts (#11388). Answering 503 lets the container health check
 * replace the task. A client still reconnecting is healthy.
 */
function respondRedisClosed(res: Response): void {
  res.status(503).json(buildHealthResponse('redis_connection_closed'));
}

function registerHealthRoutes(
  server: ReturnType<typeof express>,
  redis: Pick<RedisService, 'hasClosedConnection'>,
): void {
  server.get('/', (_req: Request, res: Response) => {
    res.redirect('/v1/health');
  });

  server.get('/v1/health', (_req: Request, res: Response) => {
    if (redis.hasClosedConnection()) {
      respondRedisClosed(res);
      return;
    }

    res.json(buildHealthResponse('ok'));
  });

  server.get('/v1/health/detailed', (_req: Request, res: Response) => {
    res.json({
      ...buildHealthResponse('ok'),
      memory: process.memoryUsage(),
      uptime: process.uptime(),
    });
  });

  server.get('/v1/health/ready', (_req: Request, res: Response) => {
    if (redis.hasClosedConnection()) {
      respondRedisClosed(res);
      return;
    }

    res.json(buildHealthResponse('ready'));
  });

  server.get('/v1/health/live', (_req: Request, res: Response) => {
    res.json(buildHealthResponse('alive'));
  });
}

async function startHealthServer(
  port: number,
  logger: LoggerService,
  redis: Pick<RedisService, 'hasClosedConnection'>,
): Promise<Server> {
  const server = express();
  registerHealthRoutes(server, redis);

  return await new Promise<Server>((resolve, reject) => {
    const httpServer = server.listen(port, () => {
      logger.debug(`Workers health server is running on port ${port}`);
      resolve(httpServer);
    });

    httpServer.on('error', reject);
  });
}

async function main() {
  // Hermetic release gate: the static AppModule import above has already
  // evaluated the complete compiled workers graph. Exit before Nest connects
  // to Redis/Postgres so CI can detect bundle TDZ/circular-import failures
  // without production infrastructure.
  if (process.env.BOOT_CHECK === '1') {
    process.exit(0);
  }

  const app = await NestFactory.createApplicationContext(AppModule, {
    abortOnError: false,
    logger: ['error'],
    snapshot: process.env.NODE_ENV === 'development',
  });

  const configService = app.get(ConfigService);
  const logger = app.get<LoggerService>(LoggerService);
  const port = configService.get('PORT');

  try {
    // Every queue job (and so every cron, which runs as a scheduled job) emits
    // one wide event. Installed before register() creates the BullMQ workers.
    installWideEventJobInstrumentation({
      identity: resolveServiceIdentity(getServiceName()),
      sink: logger,
    });

    // The context has completed all definition/handler registration and
    // bootstrap validation. Only now may workers consume already queued jobs.
    await app.get(BullRegistrar).register();

    const healthServer = await startHealthServer(
      port,
      logger,
      app.get(RedisService),
    );

    logger.debug(`Workers service is running on port ${port}`);
    logger.debug(`Cron jobs are active`);

    // This process owns a standalone health server in addition to the Nest
    // context, so one custom signal path closes both. Registering Nest's signal
    // hooks here as well runs every destroy hook twice and closes Redis clients
    // a second time during every hot reload.
    let isShuttingDown = false;
    const shutdown = async (signal: string) => {
      if (isShuttingDown) {
        return;
      }
      isShuttingDown = true;
      logger.warn(`Received ${signal}, shutting down workers gracefully`);

      await new Promise<void>((resolve, reject) => {
        healthServer.close((error) => {
          if (error) {
            reject(error);
            return;
          }

          resolve();
        });
      });

      await app.close();
      process.exit(0);
    };

    process.once('SIGTERM', () => {
      void shutdown('SIGTERM');
    });

    process.once('SIGINT', () => {
      void shutdown('SIGINT');
    });
  } catch (error: unknown) {
    logger.error('Failed to start workers service:', {
      error: getErrorMessage(error, {
        fallback: String,
        messageSource: 'error-instance',
      }),
    });
    process.exit(1);
  }
}

void main().catch((error: unknown) => {
  const bootstrapLogger = new Logger('WorkersBootstrap');
  bootstrapLogger.error('Failed to start workers service:', error);
  process.exit(1);
});
