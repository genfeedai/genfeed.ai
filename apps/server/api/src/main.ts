import type { IncomingMessage, ServerResponse } from 'node:http';
import {
  getCloudTenantObserver,
  observeCloudTenant,
} from '@api/helpers/cloud-tenant-diagnostics/cloud-tenant-diagnostics';
import './instrument';

import {
  bootstrap,
  configureLoadBalancerKeepAlive,
  HTTP_DRAIN_TIMEOUT_MS,
  registerGracefulDrain,
} from '@libs/bootstrap';

bootstrap({ app: 'api' });

import { timingSafeEqual } from 'node:crypto';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { isAgentSignupOpen } from '@api/agent-auth/utils/agent-signup-switch.util';
import { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import { pinBetterAuthClientIp } from '@api/auth/better-auth/better-auth-client-ip.util';
import { attachBetterAuthRequestLog } from '@api/auth/better-auth/better-auth-request-log.util';
import {
  isBetterAuthAdminPath,
  shouldBypassBetterAuthHandler,
} from '@api/auth/better-auth/better-auth-route-bypass.util';
import { createLazyBullBoardRouter } from '@api/bull-board/lazy-bull-board-router';
import { RedisCacheInterceptor } from '@api/cache/redis/redis-cache.interceptor';
import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { createLegacyUnsubscribeLinkRewrite } from '@api/common/middleware/legacy-unsubscribe-link.middleware';
import { createShortLinkHostRewrite } from '@api/common/middleware/short-link-host.middleware';
import { BULL_BOARD_QUEUE_NAMES } from '@api/config/bull-board-queue-names';
import { DocsService } from '@api/endpoints/docs/docs.service';
import { createReplicateWebhookBodyParser } from '@api/endpoints/webhooks/replicate/replicate-webhook-body.util';
import { AllExceptionFilter } from '@api/helpers/filters/all-exception/all-exception.filter';
import { DatabaseExceptionFilter } from '@api/helpers/filters/database-exception/database-exception.filter';
import { HttpExceptionFilter } from '@api/helpers/filters/http-exception/http-exception.filter';
import { PerformanceInterceptor } from '@api/helpers/interceptors/performance/performance.interceptor';
import { MemoryMonitorService } from '@api/helpers/memory/monitor/memory-monitor.service';
import { ValidationPipe } from '@api/helpers/pipes/validation.pipe';
import {
  isAdminIpAllowed,
  resolveAdminClientIp,
} from '@api/helpers/utils/admin-ip-allowlist/admin-ip-allowlist.util';
import { createInternalRouteEdgeGuard } from '@api/helpers/utils/internal-route-edge/internal-route-edge.util';
import { createApiJsonBodyParser } from '@api/helpers/utils/json-body-limit/json-body-limit.util';
import {
  buildStableOpenApiDocument,
  createOpenApiBuilderOptions,
} from '@api/helpers/utils/openapi/openapi-document.util';
import { maybeEmitOpenApiDocument } from '@api/helpers/utils/openapi/openapi-emit.util';
import { classifyApiSecurityEvent } from '@api/helpers/wide-event/classify-api-security-event.util';
import { describeApiRequest } from '@api/helpers/wide-event/describe-api-request.util';
import { TimeoutInterceptor } from '@api/interceptors/timeout.interceptor';
import { buildApiCorsOptionsDelegate } from '@api/oauth/oauth-cors.util';
import { buildOAuthAuthorizationServerMetadata } from '@api/oauth/oauth-metadata.util';
import { createSignedBotWebhookBodyParser } from '@api/services/bot-gateway/bot-webhook-body.util';
import { resolveGlobalIpLimit } from '@api/shared/guards/rate-limit/rate-limit-defaults';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  isProductionCloudFromReader,
  resolveTrustProxyFromReader,
} from '@genfeedai/config/deployment';
import {
  initializeLicenseVerification,
  reportLicenseVerificationWarning,
} from '@genfeedai/config/license-server';
import { redactSensitiveString } from '@genfeedai/helpers/security/redact-sensitive-value.helper';
import { assertLiveArticleColumnContract } from '@genfeedai/prisma';
import { parseAuthorizationHeader } from '@libs/auth/authorization-header';
import { ConfigService } from '@libs/config/config.service';
import {
  getGenfeedCorsOptions,
  shouldAllowLocalCorsOrigins,
} from '@libs/config/cors.config';
import { LoggerService } from '@libs/logger/logger.service';
import {
  createMajorGcLogListener,
  eventLoopLagSampler,
  scheduleHeapBaselineLog,
} from '@libs/logger/wide-event/wide-event.event-loop';
import { createWideEventMiddleware } from '@libs/logger/wide-event/wide-event.http';
import { resolveServiceIdentity } from '@libs/logger/wide-event/wide-event.trace';
import {
  buildBullMQConnection,
  parseRedisConnectionForWorkload,
  RedisWorkload,
} from '@libs/redis/redis-connection.utils';
import { Logger } from '@nestjs/common';
import { NestFactory, Reflector } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import compression from 'compression';
import cookieParser from 'cookie-parser';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import gptActionsSpec from './config/gpt-actions-openapi.json';

const apiDir = dirname(fileURLToPath(import.meta.url));
const API_GLOBAL_PREFIX = 'v1';
const DEFAULT_API_LISTEN_TIMEOUT_MS = 120_000;
const bootstrapLogger = new Logger('ApiBootstrap');

function parsePositiveTimeoutMs(
  value: string | undefined,
  fallbackMs: number,
): number {
  const timeoutMs = Number(value ?? fallbackMs);
  return Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : fallbackMs;
}

async function withStartupTimeout<T>(
  operation: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
): Promise<T> {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;

  try {
    return await Promise.race([
      operation,
      new Promise<never>((_resolve, reject) => {
        timeoutId = setTimeout(
          () => reject(new Error(timeoutMessage)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    if (timeoutId) {
      clearTimeout(timeoutId);
    }
  }
}

async function main() {
  let logger: LoggerService | undefined;

  try {
    await initializeLicenseVerification();
    const { AppModule } = await import('@api/app.module');

    // Hermetic boot-check gate (CI, on PRs): license verification and the
    // dynamic AppModule import complete before this exit, so the full compiled
    // provider graph still loads without requiring env, DB, or Redis.
    // biome-ignore lint/style/noProcessEnv: boot check exits before any provider is built
    if (process.env.BOOT_CHECK === '1') {
      process.exit(0);
    }

    bootstrapLogger.log('API bootstrap: creating Nest application');
    const app = await NestFactory.create<NestExpressApplication>(AppModule, {
      abortOnError: false,
      logger: ['error'],
      // biome-ignore lint/style/noProcessEnv: NestFactory.create runs before ConfigService exists
      snapshot: process.env.NODE_ENV === 'development',
    });
    bootstrapLogger.log('API bootstrap: Nest application created');

    // Headless OpenAPI emit gate (#1247): writes the deterministic spec
    // artifact and exits before any middleware, queues, or the listener.
    if (maybeEmitOpenApiDocument(app)) {
      process.exit(0);
    }

    const tenantObserver = getCloudTenantObserver();
    if (tenantObserver) {
      app.use(
        (
          request: IncomingMessage,
          response: ServerResponse,
          next: () => void,
        ) => {
          observeCloudTenant(tenantObserver, (observer) =>
            observer.ingress(request, response),
          );
          const bound = observeCloudTenant(tenantObserver, (observer) =>
            observer.bindRequest(request, next),
          );
          if (typeof bound !== 'function')
            observeCloudTenant(tenantObserver, (observer) =>
              observer.unavailable(),
            );
          (typeof bound === 'function' ? bound : next)();
        },
      );
    }
    const configService = app.get(ConfigService);
    logger = app.get<LoggerService>(LoggerService);
    reportLicenseVerificationWarning(logger);
    const port = configService.get('PORT');
    const apiListenTimeoutMs = parsePositiveTimeoutMs(
      configService.get('API_LISTEN_TIMEOUT_MS'),
      DEFAULT_API_LISTEN_TIMEOUT_MS,
    );

    // Cloud trusts the ALB hop; self-host trusts no forwarded header unless
    // TRUST_PROXY names the proxy, so a direct client cannot spoof request.ip.
    app.set(
      'trust proxy',
      resolveTrustProxyFromReader((key) => {
        const value = configService.get(key);
        return typeof value === 'string' ? value : undefined;
      }),
    );
    registerGracefulDrain({
      app,
      httpDrainTimeoutMs: HTTP_DRAIN_TIMEOUT_MS,
      httpServer: app.getHttpServer(),
      logger,
      serviceName: 'api',
    });

    // Lets a slow request's wide event say whether the process was blocked,
    // and logs every full collection with its marking time and live heap.
    eventLoopLagSampler.start(createMajorGcLogListener(logger));

    // One wide event per request, started before CORS, rate limiting and auth
    // so rejected requests are recorded too. Handlers enrich it through
    // enrichWideEvent; it is emitted once when the response finishes.
    app.use(
      createWideEventMiddleware({
        classifySecurityEvent: classifyApiSecurityEvent,
        describeRequest: describeApiRequest,
        identity: resolveServiceIdentity('api'),
        redactPath: redactSensitiveString,
        sink: logger,
      }),
    );

    const nodeEnv = configService.get('NODE_ENV');
    const version =
      configService.get('npm_package_version') ??
      configService.get('VERSION') ??
      '1.0.0';
    const description =
      configService.get('npm_package_description') ?? 'Genfeed.ai API';

    const options = createOpenApiBuilderOptions({ description, version });

    const docsService = app.get(DocsService);
    docsService.setOpenApiDocumentFactory(() =>
      buildStableOpenApiDocument(app, options),
    );
    docsService.setGptActionsSpec(gptActionsSpec);

    app.enableCors(
      buildApiCorsOptionsDelegate(
        getGenfeedCorsOptions({
          chromeExtensionId: configService.get('CHROME_EXTENSION_ID'),
          isDevelopment: shouldAllowLocalCorsOrigins(nodeEnv),
        }),
      ),
    );

    app.setGlobalPrefix(API_GLOBAL_PREFIX);
    app.use(
      createShortLinkHostRewrite(
        configService.get('SHORT_LINK_BASE_URL'),
        API_GLOBAL_PREFIX,
      ),
    );
    app.use(createLegacyUnsubscribeLinkRewrite(API_GLOBAL_PREFIX));

    // Internal routes are reachable only over the private network; anything the
    // public ALB forwarded to them is refused before any parsing or auth.
    app.use(
      createInternalRouteEdgeGuard(
        isProductionCloudFromReader((key) => configService.get(key)),
      ),
    );

    // Discord and Slack sign the request bytes, so their webhooks keep them.
    app.use(createSignedBotWebhookBodyParser(API_GLOBAL_PREFIX));

    app.use(express.urlencoded({ extended: false, limit: '1mb' }));

    app.use(
      '/v1/email-performance/webhooks/resend',
      express.raw({ limit: '256kb', type: 'application/json' }),
    );

    // Raw body middleware for webhook signature verification
    app.use(
      '/v1/webhooks/stripe',
      express.raw({ limit: '10mb', type: 'application/json' }),
    );
    app.use(
      '/v1/webhooks/vercel',
      express.raw({ limit: '10mb', type: 'application/json' }),
    );
    app.use(
      '/v1/webhooks/heygen',
      express.raw({ limit: '10mb', type: 'application/json' }),
    );
    app.use(
      '/v1/webhooks/x-activity',
      express.raw({ limit: '1mb', type: 'application/json' }),
    );
    app.use(
      '/v1/webhooks/instagram',
      express.raw({ limit: '1mb', type: 'application/json' }),
    );
    app.use(
      '/v1/webhooks/facebook',
      express.raw({ limit: '1mb', type: 'application/json' }),
    );

    // Better Auth parses its own request bodies, so its handler must be mounted
    // BEFORE express.json().
    const betterAuthService = app.get(BetterAuthService, { strict: false });
    if (betterAuthService?.isEnabled) {
      app.use(
        betterAuthService.basePath,
        (req: Request, res: Response, next: NextFunction) => {
          if (shouldBypassBetterAuthHandler(req.method, req.path)) {
            return next();
          }

          if (isBetterAuthAdminPath(req.path) && !isAdminIpAllowed(req)) {
            res.status(403).json({
              code: 'FORBIDDEN',
              message: `Admin access is restricted to allowlisted IPs (your IP: ${resolveAdminClientIp(req) || 'unknown'})`,
            });
            return;
          }

          pinBetterAuthClientIp(req);
          if (logger) {
            attachBetterAuthRequestLog(req, res, logger);
          }
          return betterAuthService.nodeHandler(req, res, next);
        },
      );
      logger.debug(
        `Better Auth handler mounted at ${betterAuthService.basePath}`,
      );
    }

    app.use(createReplicateWebhookBodyParser(API_GLOBAL_PREFIX));
    app.use(createApiJsonBodyParser(API_GLOBAL_PREFIX));

    const limiter = rateLimit({
      legacyHeaders: true,
      limit: resolveGlobalIpLimit(nodeEnv),
      skip: (req) =>
        req.path.startsWith('/v1/health') ||
        req.path === '/v1/openapi.json' ||
        req.path === '/v1/gpt-actions.json',
      windowMs: 1 * 60 * 1000,
      standardHeaders: 'draft-6',
    });

    app.useStaticAssets(join(apiDir, '..', 'assets'));
    app.setBaseViewsDir(join(apiDir, '..', 'views'));

    app.use(limiter);
    app.use(
      helmet({
        contentSecurityPolicy: {
          directives: {
            connectSrc: [
              "'self'",
              'wss://*.genfeed.ai',
              'https://*.genfeed.ai',
              'https://cdn.genfeed.ai',
              'https://staging-cdn.genfeed.ai',
            ],
            defaultSrc: ["'self'"],
            fontSrc: ["'self'", 'data:', 'https:'],
            frameSrc: ["'self'"],
            imgSrc: ["'self'", 'data:', 'https:'],
            objectSrc: ["'none'"],
            scriptSrc: [
              "'self'",
              ...(nodeEnv === 'production'
                ? []
                : ["'unsafe-inline'", "'unsafe-eval'"]),
            ],
            styleSrc: ["'self'", "'unsafe-inline'"],
            upgradeInsecureRequests: nodeEnv === 'production' ? [] : null,
          },
        },
        crossOriginEmbedderPolicy: false,
      }),
    );

    app.use(cookieParser());

    app.use(
      compression({
        filter: (req: Request, res: Response) => {
          if (req.headers['x-no-compression']) {
            return false;
          }
          return compression.filter(req, res);
        },
        level: 6,
        threshold: 1024,
      }),
    );

    app.useGlobalPipes(new ValidationPipe());
    app.useLogger(logger);

    // Get optional services
    const redisCacheInterceptor = app.get(RedisCacheInterceptor);
    const memoryMonitor = app.get(MemoryMonitorService, { strict: false });
    const interceptors = [
      ...(redisCacheInterceptor ? [redisCacheInterceptor] : []),
      new TimeoutInterceptor(app.get(Reflector)),
      new PerformanceInterceptor(configService, memoryMonitor),
    ];

    app.useGlobalInterceptors(...interceptors);

    // Nest resolves global filters in REVERSE registration order (last
    // registered, first matched). HttpExceptionFilter must be registered last
    // so HttpExceptions (incl. 4xx like NotFoundException) hit its
    // status-aware Sentry suppression instead of a catch-all filter.
    app.useGlobalFilters(new AllExceptionFilter(logger, configService));
    app.useGlobalFilters(new DatabaseExceptionFilter(logger, configService));
    app.useGlobalFilters(new HttpExceptionFilter(logger, configService));

    // Bull Board — the canonical list automatically includes every
    // API/workers queue plus explicitly reviewed service-local queues. It is
    // built on the first authorized request, not at startup.
    const redisConfig = parseRedisConnectionForWorkload(
      configService,
      RedisWorkload.QUEUE,
    );
    const bullBoardRouter = createLazyBullBoardRouter({
      basePath: '/admin/queues',
      connection: buildBullMQConnection(redisConfig),
      queueNames: BULL_BOARD_QUEUE_NAMES,
    });

    const expressApp = app.getHttpAdapter().getInstance();

    expressApp.get('/', (_req: Request, res: Response) => {
      res.status(200).json({
        docs: '/v1/openapi.json',
        health: '/v1/health',
        name: 'Genfeed.ai API',
        status: 'ok',
      });
    });

    expressApp.get('/robots.txt', (_req: Request, res: Response) => {
      res.type('text/plain').send('User-agent: *\nDisallow: /\n');
    });

    const platformSettingsService = app.get(PlatformSettingsService, {
      strict: false,
    });
    expressApp.get(
      '/.well-known/oauth-authorization-server',
      async (_req: Request, res: Response) => {
        // Public discovery document fetched cross-origin by browser-based MCP
        // clients before they hold any credential, so it answers with a
        // wildcard origin like the MCP server-card routes (#4553 defect 4).
        res
          .set('Access-Control-Allow-Origin', '*')
          .set('Cache-Control', 'public, max-age=300')
          .status(200)
          .json(
            buildOAuthAuthorizationServerMetadata(
              configService,
              await isAgentSignupOpen(platformSettingsService),
            ),
          );
      },
    );

    const bullBoardAuth = (req: Request, res: Response, next: NextFunction) => {
      const authHeader = req.headers.authorization;
      const expectedToken = configService.get('BULL_BOARD_AUTH_TOKEN');

      if (!expectedToken) {
        logger?.warn('Bull Board: No auth token configured, access denied');
        return res.status(401).json({
          detail: 'Bull Board authentication not configured',
          title: 'Unauthorized',
        });
      }

      const parsedAuthHeader = parseAuthorizationHeader(authHeader);
      if (parsedAuthHeader?.normalizedScheme === 'bearer') {
        const token = parsedAuthHeader.token;
        const tokenBuf = Buffer.from(token);
        const expectedBuf = Buffer.from(expectedToken);
        if (
          tokenBuf.length === expectedBuf.length &&
          timingSafeEqual(tokenBuf, expectedBuf)
        ) {
          return next();
        }
      }

      res.status(401).json({
        detail: 'Valid authentication token required to access Bull Board',
        title: 'Unauthorized',
      });
    };

    expressApp.use('/admin/queues', bullBoardAuth, bullBoardRouter);
    app.getHttpServer().once('close', () => {
      void bullBoardRouter.close();
    });

    // Sentry API-GENFEED-AI-71 / 72: refuse to bind the listener when the
    // running Prisma Article client still selects the retired title column or
    // the live table is missing `label`/`summary`. BOOT_CHECK and OpenAPI emit
    // exit above, so this only gates real traffic.
    bootstrapLogger.log('API bootstrap: verifying public article schema');
    const prisma = app.get(PrismaService);
    await assertLiveArticleColumnContract({
      clientFields: Object.keys(prisma.article.fields),
      findPresentColumns: async () => {
        const rows = await prisma.$queryRaw<Array<{ column_name: string }>>`
          SELECT column_name
          FROM information_schema.columns
          WHERE table_name = 'articles'
            AND table_schema = current_schema()
        `;
        return rows.map((row) => row.column_name);
      },
    });

    // The load balancer idles a connection for 60 s; Node's own 5 s would drop
    // it first and turn a reused connection into a 502 the API never sees.
    configureLoadBalancerKeepAlive(app.getHttpServer());

    bootstrapLogger.log(`API bootstrap: starting listener on port ${port}`);
    await withStartupTimeout(
      app.listen(port),
      apiListenTimeoutMs,
      `API listen timed out after ${apiListenTimeoutMs}ms before serving port ${port}`,
    );
    bootstrapLogger.log(`API bootstrap: listener ready on port ${port}`);
    scheduleHeapBaselineLog(logger);
    logger.debug(`API service is running on port ${port}`);
  } catch (error: unknown) {
    logger?.error('Failed to start API service:', error);
    bootstrapLogger.error(
      'API bootstrap failed',
      error instanceof Error ? error.stack : String(error),
    );
    // A failed bootstrap leaves the process alive but unbound if Redis/BullMQ
    // handles remain open. Exit loudly so ECS and boot-smoke fail fast.
    process.exit(1);
  }
}

void main();
