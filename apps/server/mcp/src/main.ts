import {
  bootstrap,
  configureLoadBalancerKeepAlive,
  HTTP_DRAIN_TIMEOUT_MS,
  registerGracefulDrain,
  setupServiceShell,
} from '@libs/bootstrap';
import '@mcp/instrument';

bootstrap({ app: 'mcp' });

import process from 'node:process';
import { McpResourceConfigurationError } from '@genfeedai/helpers/integrations/mcp-resource.helper';
import {
  getGenfeedCorsOptions,
  shouldAllowLocalCorsOrigins,
} from '@libs/config/cors.config';
import { LoggerService } from '@libs/logger/logger.service';
import { AppModule } from '@mcp/app.module';
import { ConfigService } from '@mcp/config/config.service';
import { createBrowserRedirectMiddleware } from '@mcp/mcp/browser-redirect';
import { resolveClientLogo } from '@mcp/mcp/client-logos';
import { mcpRequestId } from '@mcp/mcp/public-discovery';
import {
  getPublicMcpUrl,
  getPublicWebsiteUrl,
  renderSetupPage,
  resolvePublicMcpResource,
  resolveSetupPageTab,
} from '@mcp/mcp/setup-page';
import { registerWellKnownRoutes } from '@mcp/mcp/well-known-routes';
import { AuthService } from '@mcp/services/auth.service';
import { logMcpFailure } from '@mcp/services/mcp-failure-log.util';
import { RateLimitService } from '@mcp/services/rate-limit.service';
import {
  CARD_DIRECT_ANSWER_PATH,
  StreamableHttpService,
} from '@mcp/services/streamable-http.service';
import { mcpAccessModeMiddleware } from '@mcp/shared/middleware/mcp-access-mode.middleware';
import { createMcpAuthMiddleware } from '@mcp/shared/middleware/mcp-auth.middleware';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import express from 'express';

const MCP_CORS_ALLOWED_HEADERS = [
  'Authorization',
  'Content-Type',
  'Last-Event-ID',
  'Mcp-Protocol-Version',
  'Mcp-Method',
  'Mcp-Name',
  'Mcp-Session-Id',
].join(', ');

const MCP_CORS_EXPOSED_HEADERS = [
  'Mcp-Protocol-Version',
  'Mcp-Session-Id',
  'Retry-After',
  'RateLimit-Limit',
  'RateLimit-Remaining',
  'RateLimit-Reset',
  'WWW-Authenticate',
  'X-RateLimit-Limit',
  'X-RateLimit-Remaining',
  'X-RateLimit-Reset',
].join(', ');

async function main(): Promise<void> {
  // Resolved once, before anything listens: a configured MCP URL the shared
  // rule rejects throws `McpResourceConfigurationError` naming the variable,
  // so the deployment fails here instead of at a user's token exchange with
  // an opaque `invalid_target` (#4553 defect 1).
  const mcpResource = resolvePublicMcpResource();

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    abortOnError: false,
    logger: ['error'],
    snapshot: process.env.NODE_ENV === 'development',
  });

  const configService = app.get(ConfigService);
  const logger = app.get(LoggerService);
  const authService = app.get(AuthService);
  const rateLimitService = app.get(RateLimitService);
  const streamableHttpService = app.get(StreamableHttpService);

  const port = configService.get('PORT');

  registerGracefulDrain({
    app,
    httpDrainTimeoutMs: HTTP_DRAIN_TIMEOUT_MS,
    httpServer: app.getHttpServer(),
    logger,
    serviceName: 'mcp',
  });
  setupServiceShell(app, { wideEventSink: logger });

  app.enableCors({
    ...getGenfeedCorsOptions({
      additionalOrigins: ['https://mcp.genfeed.ai'],
      chromeExtensionId: configService.get('CHROME_EXTENSION_ID'),
      isDevelopment: shouldAllowLocalCorsOrigins(configService.get('NODE_ENV')),
    }),
    allowedHeaders: MCP_CORS_ALLOWED_HEADERS,
    exposedHeaders: MCP_CORS_EXPOSED_HEADERS,
  });

  const expressApp = app.getHttpAdapter().getInstance();

  const mcpAuthMiddleware = createMcpAuthMiddleware({
    authService,
    rateLimitService,
  });

  registerWellKnownRoutes(expressApp);

  expressApp.post(
    ['/mcp', '/mcp/claude', '/mcp/chatgpt', '/mcp/admin'],
    express.json({ limit: '1mb' }),
    mcpAccessModeMiddleware,
    mcpAuthMiddleware,
    (req: Request, res: Response) => {
      streamableHttpService.handlePost(req, res).catch((err) => {
        logMcpFailure(
          logger,
          'error',
          'Failed to handle MCP POST request',
          err,
        );
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: '2.0',
            id: mcpRequestId(req.body),
            error: { code: -32603, message: 'Internal server error' },
          });
        }
      });
    },
  );

  // A browser that follows a link to the endpoint gets the page that explains
  // the connection; an MCP client falls through to its 401 challenge.
  expressApp.get(
    ['/mcp', '/mcp/claude', '/mcp/chatgpt'],
    createBrowserRedirectMiddleware(getPublicWebsiteUrl),
  );

  expressApp.get(
    ['/mcp', '/mcp/claude', '/mcp/chatgpt', '/mcp/admin'],
    mcpAccessModeMiddleware,
    mcpAuthMiddleware,
    (req: Request, res: Response) => {
      streamableHttpService.handleGet(req, res).catch((err) => {
        logMcpFailure(logger, 'error', 'Failed to handle MCP GET request', err);
        if (!res.headersSent) {
          res.status(500).json({ error: 'Internal server error' });
        }
      });
    },
  );

  expressApp.delete(
    ['/mcp', '/mcp/claude', '/mcp/chatgpt', '/mcp/admin'],
    mcpAccessModeMiddleware,
    mcpAuthMiddleware,
    (req: Request, res: Response) => {
      streamableHttpService.handleDelete(req, res).catch((err) => {
        logMcpFailure(
          logger,
          'error',
          'Failed to handle MCP DELETE request',
          err,
        );
        if (!res.headersSent) {
          res.status(500).json({ error: 'Internal server error' });
        }
      });
    },
  );

  // The approval card answers here instead of through a host tool call
  // (#13248). The card's sandbox has an origin no allowlist names, so the
  // capability in the body is the authorization and any origin may POST it.
  // A text body keeps the request simple: the browser sends no preflight.
  expressApp.post(
    CARD_DIRECT_ANSWER_PATH,
    express.text({ limit: '16kb', type: '*/*' }),
    (req: Request, res: Response) => {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'no-store');
      streamableHttpService
        .handleCardAnswer(req.body)
        .then(({ body, status }) => {
          res.status(status).json(body);
        })
        .catch((err) => {
          logMcpFailure(
            logger,
            'error',
            'Failed to handle an approval card answer',
            err,
          );
          if (!res.headersSent) {
            res.status(500).json({ error: 'Internal server error' });
          }
        });
    },
  );

  // The `/mcp` routes above are the only transport that serves MCP traffic;
  // record that they are live so health and manifest endpoints report the real
  // thing rather than a separate, unused server instance.
  streamableHttpService.markTransportMounted();

  app.use('/', (req: Request, res: Response, next: NextFunction) => {
    const clientLogo = resolveClientLogo(req.path);
    if (clientLogo) {
      res
        .type('image/svg+xml')
        .set('Cache-Control', 'public, max-age=86400')
        .send(clientLogo);
      return;
    }

    const setupTab = resolveSetupPageTab(req.path);
    if (setupTab) {
      const preferred = req.accepts(['html', 'json']);
      if (preferred === 'json') {
        res.json({
          endpoint: getPublicMcpUrl(),
          service: 'mcp',
          status: 'healthy',
          transport: 'streamable-http',
        });
        return;
      }

      res.type('html').send(renderSetupPage(setupTab));
      return;
    }

    if (req.path === '/v1') {
      res.redirect('/v1/docs');
    } else {
      next();
    }
  });

  app.setGlobalPrefix('v1');

  // Outlast the load balancer's 60 s idle timeout, or a reused connection
  // that Node just dropped comes back as a 502.
  configureLoadBalancerKeepAlive(app.getHttpServer());
  await app.listen(port);

  logger.debug(`MCP service is running on port ${port}`);
  logger.debug(
    `Streamable HTTP transport available at /mcp: ${streamableHttpService.isTransportReady()}`,
  );
  logger.debug(
    `OAuth protected resource ${mcpResource.identifier} (from ${mcpResource.sourceKey ?? 'the built-in default'})`,
  );
}

void main().catch((error: unknown) => {
  const bootstrapLogger = new Logger('McpBootstrap');
  if (error instanceof McpResourceConfigurationError) {
    bootstrapLogger.error(`Refusing to start MCP service: ${error.message}`);
  } else {
    bootstrapLogger.error('Failed to start MCP service:', error);
  }
  process.exit(1);
});
