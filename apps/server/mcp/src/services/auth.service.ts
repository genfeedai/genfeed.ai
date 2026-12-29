import { createHash } from 'node:crypto';
import {
  ApiKeyScope,
  hasExplicitApiKeyAdminScope,
  MCP_ACTION_ORIGIN_PROOF_HEADER,
} from '@genfeedai/contracts';
import {
  UNATTRIBUTED_FORWARDED_HEADER,
  UNATTRIBUTED_FORWARDED_VALUE,
} from '@genfeedai/contracts/constants';
import {
  type McpAccessMode,
  type McpRole,
  parseMcpAccessMode,
} from '@genfeedai/mcp-kit';
import { parseAuthorizationHeader } from '@libs/auth/authorization-header';
import { LoggerService } from '@libs/logger/logger.service';
import { ConfigService } from '@mcp/config/config.service';
import { logMcpFailure } from '@mcp/services/mcp-failure-log.util';
import type { McpPermissions } from '@mcp/services/mcp-permissions';
import type { McpAuthContext } from '@mcp/shared/interfaces/mcp-request.interface';
import { resolveApiBaseUrl } from '@mcp/shared/utils/api-url.util';
import { createMcpOriginProof } from '@mcp/shared/utils/mcp-origin-proof.util';
import { HttpService } from '@nestjs/axios';
import { Injectable } from '@nestjs/common';
import { firstValueFrom } from 'rxjs';

export interface AuthResult {
  permissions?: McpPermissions;
  valid: boolean;
  accessMode?: McpAccessMode;
  /** The API key row behind the bearer, when it is a key. */
  apiKeyId?: string;
  userId?: string;
  organizationId?: string;
  role?: McpRole;
  isApiKey?: boolean;
  hasBrandKitEditAccess?: boolean;
  /** The user let this connection act in all of their organizations. */
  canSwitchOrganizations?: boolean;
  error?: string;
  /**
   * The identity check itself failed (timeout, network, upstream 5xx), so the
   * token was never judged. Callers answer 503 + `Retry-After`, never a 401:
   * a 401 makes an MCP client discard a perfectly good connection and ask the
   * user to authorize again.
   */
  isUnavailable?: boolean;
  /**
   * The API answered the identity check with 429: the caller is throttled.
   * The token was never judged, and it is not an outage, so callers answer 429 rather than a 503 that reads as "retry".
   */
  isRateLimited?: boolean;
  /** Seconds the upstream asked callers to wait (e.g. its `Retry-After`). */
  retryAfterSeconds?: number;
}

/** How long a client should wait before retrying a transient auth failure. */
export const AUTH_UNAVAILABLE_RETRY_AFTER_SECONDS = 5;

/** Short-lived identity cache to avoid a /auth/whoami hop on every MCP call. */
const WHOAMI_CACHE_TTL_MS = 60_000;
const WHOAMI_CACHE_MAX = 5_000;
const TIMEOUT_ERROR_PATTERN = /timeout/i;

@Injectable()
export class AuthService {
  private readonly whoamiCache = new Map<
    string,
    { result: AuthResult; expiresAt: number }
  >();
  private readonly identityInFlight = new Map<string, Promise<AuthResult>>();

  constructor(
    private readonly httpService: HttpService,
    private readonly configService: ConfigService,
    private readonly logger: LoggerService,
  ) {}

  // One identity read per minute per connected credential, even across tabs.
  private readonly watchers = new Map<
    string,
    { listeners: Set<(identity: AuthResult) => void>; timer: NodeJS.Timeout }
  >();
  watchPermissions(
    token: string,
    initial: McpAuthContext,
    changed: () => void,
    revoked: () => void,
  ) {
    const snapshot = (identity: McpAuthContext) =>
      JSON.stringify([
        identity.organizationId,
        identity.userId,
        identity.role,
        identity.accessMode,
        identity.canSwitchOrganizations,
        identity.permissions,
      ]);
    let previous = snapshot(initial);
    const listener = (identity: AuthResult) => {
      if (identity.isUnavailable || identity.isRateLimited) return;
      if (
        !identity.valid ||
        identity.userId !== initial.userId ||
        identity.organizationId !== initial.organizationId ||
        identity.accessMode !== initial.accessMode
      ) {
        revoked();
        return;
      }
      const current = snapshot(identity);
      if (current !== previous) {
        previous = current;
        changed();
      }
    };
    const key = createHash('sha256').update(token).digest('hex');
    let watcher = this.watchers.get(key);
    if (!watcher) {
      const listeners = new Set<(identity: AuthResult) => void>();
      const timer = setInterval(async () => {
        const identity = await this.authenticateRequest(token);
        for (const notify of listeners) notify(identity);
      }, WHOAMI_CACHE_TTL_MS);
      timer.unref();
      watcher = { listeners, timer };
      this.watchers.set(key, watcher);
    }
    watcher.listeners.add(listener);
    return () => {
      watcher.listeners.delete(listener);
      if (watcher.listeners.size === 0 && this.watchers.get(key) === watcher) {
        clearInterval(watcher.timer);
        this.watchers.delete(key);
      }
    };
  }
  private cacheGet(key: string): AuthResult | null {
    const entry = this.whoamiCache.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      this.whoamiCache.delete(key);
      return null;
    }
    if (entry.result.isRateLimited) {
      return {
        ...entry.result,
        retryAfterSeconds: Math.max(
          1,
          Math.ceil((entry.expiresAt - Date.now()) / 1000),
        ),
      };
    }
    return entry.result;
  }

  private cacheSet(
    key: string,
    result: AuthResult,
    ttlMs = WHOAMI_CACHE_TTL_MS,
  ): void {
    // Bounded LRU-ish: drop the oldest inserted key when at capacity.
    if (this.whoamiCache.size >= WHOAMI_CACHE_MAX) {
      const oldest = this.whoamiCache.keys().next().value;
      if (oldest !== undefined) this.whoamiCache.delete(oldest);
    }
    this.whoamiCache.set(key, {
      expiresAt: Date.now() + ttlMs,
      result,
    });
  }

  async authenticateRequest(bearerToken: string): Promise<AuthResult> {
    try {
      if (!bearerToken || bearerToken.length < 32) {
        this.logger.warn('Invalid token format');
        return { error: 'Invalid token format', valid: false };
      }

      // Honor upstream throttling for every credential. Only session tokens
      // reuse successful identities: gf_ keys must see revocation immediately.
      const isUserIssuedApiKey = bearerToken.startsWith('gf_');
      const cacheKey = createHash('sha256').update(bearerToken).digest('hex');
      const cached = this.cacheGet(cacheKey);
      if (cached) return cached;

      if (isUserIssuedApiKey) {
        return await this.resolveIdentity(
          bearerToken,
          isUserIssuedApiKey,
          cacheKey,
        );
      }
      // Requests that arrive while the first one is still asking share its
      // answer, so a burst on one connection makes one lookup, not one each.
      const pending = this.identityInFlight.get(cacheKey);
      if (pending) return await pending;
      const lookup = this.resolveIdentity(
        bearerToken,
        isUserIssuedApiKey,
        cacheKey,
      ).finally(() => {
        this.identityInFlight.delete(cacheKey);
      });
      this.identityInFlight.set(cacheKey, lookup);
      return await lookup;
    } catch (error: unknown) {
      logMcpFailure(this.logger, 'error', 'Authentication check error', error);
      return {
        error: 'Auth service temporarily unavailable',
        isUnavailable: true,
        retryAfterSeconds: AUTH_UNAVAILABLE_RETRY_AFTER_SECONDS,
        valid: false,
      };
    }
  }

  /** One identity lookup against the API. Never throws: a failure is an `AuthResult`. */
  private async resolveIdentity(
    bearerToken: string,
    isUserIssuedApiKey: boolean,
    cacheKey: string,
  ): Promise<AuthResult> {
    try {
      const baseUrl = resolveApiBaseUrl(
        this.configService.get('GENFEEDAI_API_URL') as string | undefined,
      );
      const mcpOriginProof = createMcpOriginProof(
        this.configService.get('GENFEEDAI_API_KEY') as string | undefined,
      );

      // Single identity endpoint for BOTH token types: the API's global
      // CombinedAuthGuard routes `gf_` keys to ApiKeyAuthGuard and Better Auth
      // session JWTs to BetterAuthGuard, then `/auth/whoami` returns the
      // resolved org/user/role for either.
      const response = await firstValueFrom(
        this.httpService.get(`${baseUrl}/auth/whoami`, {
          headers: {
            Authorization: `Bearer ${bearerToken}`,
            [UNATTRIBUTED_FORWARDED_HEADER]: UNATTRIBUTED_FORWARDED_VALUE,
            ...(mcpOriginProof
              ? { [MCP_ACTION_ORIGIN_PROOF_HEADER]: mcpOriginProof }
              : {}),
          },
          timeout: 5000,
        }),
      );

      if (response.status === 200) {
        const data = response.data?.data ?? {};
        const organizationId: string | undefined = data.organization?.id;
        const userId: string | undefined = data.user?.id;

        if (!organizationId || !userId) {
          return {
            error: 'Token resolved but identity is incomplete',
            valid: false,
          };
        }

        const isApiKey = data.isApiKey === true || isUserIssuedApiKey;
        const scopes: string[] = Array.isArray(data.scopes) ? data.scopes : [];
        const result: AuthResult = {
          permissions: {
            scopes: isApiKey ? scopes : undefined,
            unavailableModules: Array.isArray(data.unavailableModules)
              ? data.unavailableModules
              : [],
            canManageSettings: data.canManageSettings === true,
            canReadAds: data.canReadAds === true,
          },
          accessMode: parseMcpAccessMode(data.mcpAccessMode),
          ...(typeof data.apiKeyId === 'string' && data.apiKeyId
            ? { apiKeyId: data.apiKeyId }
            : {}),
          canSwitchOrganizations: data.canSwitchOrganizations === true,
          isApiKey,
          organizationId,
          hasBrandKitEditAccess:
            !isApiKey ||
            scopes.includes(ApiKeyScope.BRAND_KIT_WRITE) ||
            scopes.includes(ApiKeyScope.BRANDS_WRITE),
          role: this.resolveRole(data.role, isApiKey, scopes),
          userId,
          valid: true,
        };
        if (!isUserIssuedApiKey) {
          this.cacheSet(cacheKey, result);
        }
        return result;
      }

      return { error: 'Invalid token', valid: false };
    } catch (error: unknown) {
      const errorObj = error as {
        code?: string;
        response?: { headers?: Record<string, unknown>; status?: number };
        message?: string;
      };

      const status = errorObj?.response?.status;
      if (status === 401 || status === 403) {
        this.logger.warn('Invalid bearer token');
        return { error: 'Invalid bearer token', valid: false };
      }

      const upstreamRetryAfter = Number(
        errorObj?.response?.headers?.['retry-after'],
      );
      if (status === 429) {
        this.logger.warn('Identity check was rate limited by the API');
        const retryAfterSeconds =
          Number.isFinite(upstreamRetryAfter) && upstreamRetryAfter > 0
            ? Math.ceil(upstreamRetryAfter)
            : AUTH_UNAVAILABLE_RETRY_AFTER_SECONDS;
        const result = {
          error:
            'Genfeed API refused this connection with 429: the account is rate limited.',
          isRateLimited: true,
          retryAfterSeconds,
          valid: false,
        };
        this.cacheSet(cacheKey, result, retryAfterSeconds * 1000);
        return result;
      }

      const isTimeout =
        errorObj?.code === 'ECONNABORTED' ||
        errorObj?.code === 'ETIMEDOUT' ||
        (typeof errorObj?.message === 'string' &&
          TIMEOUT_ERROR_PATTERN.test(errorObj.message));
      if (isTimeout) {
        logMcpFailure(
          this.logger,
          'warn',
          'Authentication check timed out',
          error,
        );
      } else {
        logMcpFailure(
          this.logger,
          'error',
          'Authentication check error',
          error,
        );
      }
      return {
        error: 'Auth service temporarily unavailable',
        isUnavailable: true,
        retryAfterSeconds:
          Number.isFinite(upstreamRetryAfter) && upstreamRetryAfter > 0
            ? Math.ceil(upstreamRetryAfter)
            : AUTH_UNAVAILABLE_RETRY_AFTER_SECONDS,
        valid: false,
      };
    }
  }

  /**
   * Map a Genfeed organization role key (`MemberRole`: owner | admin | creator
   * | analytics | user | support) to the coarse MCP role tier used for tool
   * gating. `owner` is the highest org role, so it must satisfy `admin`-gated
   * tools (otherwise org owners are denied every admin MCP tool).
   *
   * API keys never inherit that membership mapping. A `gf_` key stays on the
   * `user` tier unless it was explicitly granted the privileged `admin` scope.
   *
   * Anything unrecognised — including an empty string, which whoami returns when
   * the caller has no active membership (a removed member, or self-hosted
   * single-tenant where memberships aren't modelled) — maps to the `user` tier.
   * This is deliberate deny-by-default for admin-gated tools while still
   * permitting user-tier tools; the API independently re-enforces membership on
   * the actual calls, so a no-membership caller cannot mutate another org.
   */
  private resolveRole(
    role: string | undefined,
    isApiKey: boolean,
    scopes: readonly string[],
  ): McpRole {
    if (isApiKey && !hasExplicitApiKeyAdminScope(scopes)) {
      return 'user';
    }
    if (role === 'superadmin') return 'superadmin';
    if (role === 'owner' || role === 'admin') return 'admin';
    return 'user';
  }

  extractBearerToken(authHeader: string | undefined): string | null {
    const parsed = parseAuthorizationHeader(authHeader);
    if (parsed?.normalizedScheme !== 'bearer') {
      return null;
    }
    return parsed.token;
  }
}
