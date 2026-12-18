import type { McpAccessMode } from '@genfeedai/mcp-kit';
import { rejectMcpRequestIfApiKeyInUrl } from '@libs/auth/url-credentials';
import {
  isPublicMcpRequest,
  mcpRequestBudget,
  mcpRequestId,
} from '@mcp/mcp/public-discovery';
import { getMcpWwwAuthenticateHeader } from '@mcp/mcp/setup-page';
import { AUTH_UNAVAILABLE_RETRY_AFTER_SECONDS } from '@mcp/services/auth.service';
import { applyRateLimitHeaders } from '@mcp/services/rate-limit.service';
import type { McpAuthMiddlewareDependencies } from '@mcp/shared/interfaces/mcp-auth-middleware.interface';
import type { McpRequest } from '@mcp/shared/interfaces/mcp-request.interface';
import {
  classifyMcpToolFailure,
  mcpJsonRpcError,
} from '@mcp/tools/mcp-tool-error';
import type { NextFunction, Response } from 'express';

/**
 * A Claude or admin route serves only the connection consented for it, and the
 * standard route never serves an admin connection: the `admin` scope and the
 * admin tools stay on `/mcp/admin`. A standard token on the Claude route has
 * always been refused; a Claude token on the standard route is narrowed
 * instead.
 */
function isConnectorRouteMismatch(
  route: McpAccessMode | undefined,
  key: McpAccessMode | undefined,
): boolean {
  if (route === 'claude' || route === 'admin') {
    return key !== route;
  }
  return key === 'admin';
}

function connectorMismatchMessage(route: McpAccessMode | undefined): string {
  return route === 'admin'
    ? 'Authorize the admin connector with its own browser OAuth connection, signed in as a Genfeed staff owner or admin, or connect a headless agent with an operator key minted by a platform superadmin. Existing standard tokens and ordinary API keys cannot be used here.'
    : route === 'claude'
      ? 'Authorize the Claude connector with its own browser OAuth connection. Existing standard tokens and manual API keys cannot be used here.'
      : 'This token belongs to the admin connector. Use it on the admin endpoint, or authorize the standard connector separately.';
}

function authError(
  id: string | number | null,
  status: 401 | 429,
  message: string,
  retryAfterSeconds?: number,
) {
  const code = status === 429 ? -32029 : -32001;
  const failure = classifyMcpToolFailure({
    message,
    status,
    retryAfterSeconds,
  });
  return failure
    ? mcpJsonRpcError(id, code, failure)
    : { jsonrpc: '2.0', id, error: { code, message } };
}

export function createMcpAuthMiddleware({
  authService,
  rateLimitService,
}: McpAuthMiddlewareDependencies) {
  return async (req: McpRequest, res: Response, next: NextFunction) => {
    const id = mcpRequestId(req.body);
    if (
      rejectMcpRequestIfApiKeyInUrl(
        req,
        res,
        getMcpWwwAuthenticateHeader(req.routeAccessMode),
        id,
      )
    ) {
      return;
    }

    const token = authService.extractBearerToken(req.headers.authorization);

    // Per-caller request cap (sliding window), keyed by hashed token when
    // present, else client IP. Checked before auth so a single client's request
    // rate is bounded even while its identity is being resolved.
    const rateLimit = await rateLimitService.consume(
      rateLimitService.keyFor(token, req.ip),
      mcpRequestBudget(req.method, req.body, Boolean(token)),
    );
    applyRateLimitHeaders(res, rateLimit);
    if (!rateLimit.allowed) {
      const message = `Rate limit exceeded. Retry after ${rateLimit.retryAfterSeconds}s.`;
      res
        .status(429)
        .json(authError(id, 429, message, rateLimit.retryAfterSeconds));
      return;
    }

    if (!token) {
      if (isPublicMcpRequest(req.body)) {
        next();
        return;
      }

      res.setHeader(
        'WWW-Authenticate',
        getMcpWwwAuthenticateHeader(req.routeAccessMode),
      );
      const message =
        'Unauthorized. Authorize this client with Genfeed OAuth, or send a Genfeed API key as a bearer token.';
      res.status(401).json(authError(id, 401, message));
      return;
    }

    const authResult = await authService.authenticateRequest(token);

    if (authResult.isRateLimited) {
      const retryAfterSeconds =
        authResult.retryAfterSeconds ?? AUTH_UNAVAILABLE_RETRY_AFTER_SECONDS;
      const message = authResult.error || 'Rate limited by the Genfeed API';
      res.setHeader('Retry-After', String(retryAfterSeconds));
      res.status(429).json(authError(id, 429, message, retryAfterSeconds));
      return;
    }

    // The identity check failed, not the token: a 401 here would make the
    // client drop a good connection and ask the user to authorize again.
    if (authResult.isUnavailable) {
      res.setHeader(
        'Retry-After',
        `${authResult.retryAfterSeconds ?? AUTH_UNAVAILABLE_RETRY_AFTER_SECONDS}`,
      );
      res.status(503).json({
        error: {
          code: -32002,
          message: 'Genfeed could not verify your connection. Retry shortly.',
        },
        id,
        jsonrpc: '2.0',
      });
      return;
    }

    const isConnectorMismatch =
      authResult.valid &&
      isConnectorRouteMismatch(req.routeAccessMode, authResult.accessMode);
    if (!authResult.valid || isConnectorMismatch) {
      res.setHeader(
        'WWW-Authenticate',
        getMcpWwwAuthenticateHeader(req.routeAccessMode),
      );
      const message = authResult.valid
        ? connectorMismatchMessage(req.routeAccessMode)
        : authResult.error || 'Invalid token';
      res.status(401).json(authError(id, 401, message));
      return;
    }

    req.authContext = {
      ...(authResult.permissions
        ? { permissions: authResult.permissions }
        : {}),
      accessMode: authResult.accessMode,
      apiKeyId: authResult.apiKeyId,
      canSwitchOrganizations: authResult.canSwitchOrganizations,
      hasBrandKitEditAccess: authResult.hasBrandKitEditAccess,
      organizationId: authResult.organizationId,
      role: authResult.role || 'user',
      token,
      userId: authResult.userId,
    };

    next();
  };
}
