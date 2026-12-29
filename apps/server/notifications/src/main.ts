import {
  bootstrap,
  configureLoadBalancerKeepAlive,
  HTTP_DRAIN_TIMEOUT_MS,
  registerGracefulDrain,
  setupServiceShell,
} from '@libs/bootstrap';
import '@notifications/instrument';

bootstrap({ app: 'notifications' });

import process from 'node:process';
import type { IEnvConfig } from '@genfeedai/config';
import { RedisIoAdapter } from '@libs/adapters/redis-io.adapter';
import {
  getGenfeedCorsOptions,
  shouldAllowLocalCorsOrigins,
} from '@libs/config/cors.config';
import { LoggerService } from '@libs/logger/logger.service';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from '@notifications/app.module';
import { ConfigService } from '@notifications/config/config.service';

async function main() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    abortOnError: false,
    logger: ['error'],
    snapshot: process.env.NODE_ENV === 'development',
  });

  const configService = app.get(ConfigService);
  const logger = app.get<LoggerService>(LoggerService);
  const port = configService.get('PORT');

  // Configure Redis Socket.IO adapter. Pass the ConfigService through so the
  // adapter resolves its own isolated SOCKET workload connection (#1186),
  // including any REDIS_SOCKET_URL / REDIS_SOCKET_DB override.
  const redisIoAdapter = new RedisIoAdapter(
    app,
    { get: (key: string) => configService.get(key as keyof IEnvConfig) },
    logger,
  );

  registerGracefulDrain({
    app,
    httpDrainTimeoutMs: HTTP_DRAIN_TIMEOUT_MS,
    httpServer: app.getHttpServer(),
    logger,
    serviceName: 'notifications',
  });

  try {
    setupServiceShell(app, {
      redirectPaths: ['/', '/docs'],
      redirectTarget: '/v1/health',
      wideEventSink: logger,
    });

    app.setGlobalPrefix('v1');

    // Enable CORS for API communication
    app.enableCors(
      getGenfeedCorsOptions({
        chromeExtensionId: configService.get('CHROME_EXTENSION_ID'),
        isDevelopment: shouldAllowLocalCorsOrigins(
          configService.get('NODE_ENV'),
        ),
      }),
    );

    await redisIoAdapter.connectToRedis();
    app.useWebSocketAdapter(redisIoAdapter);

    // Outlast the load balancer's 60 s idle timeout, or a reused connection
    // that Node just dropped comes back as a 502.
    configureLoadBalancerKeepAlive(app.getHttpServer());
    await app.listen(port);
    logger.debug(`Notifications service is running on port ${port}`);
  } catch (error: unknown) {
    logger.error('Failed to start notifications service:', error);
    process.exit(1);
  }
}

void main();
