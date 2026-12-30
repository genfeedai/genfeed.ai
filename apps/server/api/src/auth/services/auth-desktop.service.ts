import { randomBytes } from 'node:crypto';
import { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import type { IDesktopSessionCookie } from '@api/auth/better-auth/better-auth.types';
import type {
  CreateDesktopAuthCodeDto,
  DesktopAuthCodeStatusDto,
  ExchangeDesktopAuthCodeDto,
} from '@api/auth/dto/desktop-auth.dto';
import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import {
  buildCodeChallenge,
  hashToken,
  safeEqual,
  toBase64Url,
} from '@api/auth/shared/pkce.util';
import { ApiKeysService } from '@api/collections/api-keys/services/api-keys.service';
import { getIsSuperAdmin } from '@api/helpers/utils/auth/auth.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActionOrigin,
  ApiKeyCategory,
  ApiKeyScope,
} from '@genfeedai/contracts';
import { DESKTOP_SESSION_API_KEY_KIND } from '@genfeedai/contracts/constants';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Request } from 'express';

const DESKTOP_AUTH_CODE_TTL_MS = 5 * 60 * 1000;
// Exchanged codes stay readable for the browser handoff page, which polls
// `getCodeStatus` until the desktop app has used the code. Cleanup only
// removes them once nobody can still be waiting on that answer.
const DESKTOP_AUTH_CODE_USED_RETENTION_MS = DESKTOP_AUTH_CODE_TTL_MS;
const DESKTOP_SESSION_TTL_MS = 90 * 24 * 60 * 60 * 1000;

const DESKTOP_STANDARD_SCOPES: string[] = [
  ApiKeyScope.VIDEOS_READ,
  ApiKeyScope.VIDEOS_CREATE,
  ApiKeyScope.VIDEOS_UPDATE,
  ApiKeyScope.IMAGES_READ,
  ApiKeyScope.IMAGES_CREATE,
  ApiKeyScope.IMAGES_UPDATE,
  ApiKeyScope.IMAGES_DELETE,
  ApiKeyScope.PROMPTS_READ,
  ApiKeyScope.PROMPTS_CREATE,
  ApiKeyScope.ARTICLES_READ,
  ApiKeyScope.ARTICLES_CREATE,
  ApiKeyScope.BRANDS_READ,
  ApiKeyScope.CREDITS_READ,
  ApiKeyScope.POSTS_DRAFT,
  ApiKeyScope.ANALYTICS_READ,
];

const DESKTOP_ADMIN_SCOPES: string[] = [
  ...DESKTOP_STANDARD_SCOPES,
  ApiKeyScope.ADMIN,
  ApiKeyScope.CREDITS_PROVISION,
];

type DesktopAuthRecord = {
  codeChallenge: string;
  expiresAt: Date;
  id: string;
  organizationId: string;
  scopes: string[];
  stateHash: string;
  userEmail?: string;
  userId: string;
  userName?: string;
};

type DesktopAuthCodeStatus = 'exchanged' | 'expired' | 'pending';

interface DesktopAuthCodeStatusResult {
  status: DesktopAuthCodeStatus;
}

interface DesktopAuthExchangeResult {
  issuedAt: string;
  session: IDesktopSessionCookie;
  token: string;
  userEmail?: string;
  userId: string;
  userName?: string;
}

@Traced()
@Injectable()
export class AuthDesktopService {
  constructor(
    private readonly apiKeysService: ApiKeysService,
    private readonly betterAuthService: BetterAuthService,
    private readonly logger: LoggerService,
    private readonly prisma: PrismaService,
  ) {}

  /** The key comes from the authenticated bearer, never a caller-supplied id. */
  async signOut(user: User): Promise<void> {
    const { apiKeyId, organizationId, userId } = user;
    if (!user.isApiKey || !apiKeyId || !organizationId || !userId) {
      throw new ForbiddenException('Desktop key required.');
    }
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.apiKey.updateMany({
        data: { isRevoked: true, revokedAt: new Date() },
        where: {
          id: apiKeyId,
          organizationId: user.organizationId,
          userId: user.userId,
          isRevoked: false,
          metadata: { path: ['kind'], equals: DESKTOP_SESSION_API_KEY_KIND },
        },
      });
      if (!count) throw new ForbiddenException('Desktop key required.');
      await tx.session.deleteMany({
        where: { userId: user.userId, desktopApiKeyId: apiKeyId },
      });
    });
    await this.apiKeysService.invalidateRotationCaches(
      organizationId,
      apiKeyId,
      apiKeyId,
    );
  }

  async createCode(
    user: User,
    request: Request,
    dto: CreateDesktopAuthCodeDto,
  ): Promise<{ code: string; expiresAt: string; state: string }> {
    const userId = user.userId ?? user.id;
    const organizationId = user.organizationId;

    if (!userId || !organizationId) {
      throw new UnauthorizedException('User identity is incomplete');
    }

    const scopes = getIsSuperAdmin(user, request)
      ? DESKTOP_ADMIN_SCOPES
      : DESKTOP_STANDARD_SCOPES;

    const now = Date.now();
    const expiresAt = now + DESKTOP_AUTH_CODE_TTL_MS;
    const code = toBase64Url(randomBytes(32));
    const email = user.emailAddresses?.[0]?.emailAddress;
    const name = [user.firstName, user.lastName].filter(Boolean).join(' ');

    // sql-risk-audit: ignore bulk-write-tenant-review -- Global TTL cleanup uses expiresAt/usedAt predicates on short-lived auth codes, not tenant content.
    // tenant-scope-ignore: global TTL cleanup of expired or used one-time desktop codes
    await this.prisma.desktopAuthCode.deleteMany({
      where: {
        OR: [
          { expiresAt: { lte: new Date() } },
          {
            usedAt: {
              lte: new Date(now - DESKTOP_AUTH_CODE_USED_RETENTION_MS),
            },
          },
        ],
      },
    });

    await this.prisma.desktopAuthCode.create({
      data: {
        codeChallenge: dto.codeChallenge,
        codeHash: hashToken(code),
        expiresAt: new Date(expiresAt),
        organizationId,
        scopes,
        stateHash: hashToken(dto.state),
        userEmail: email || undefined,
        userId,
        userName: name || undefined,
      },
    });

    return {
      code,
      expiresAt: new Date(expiresAt).toISOString(),
      state: dto.state,
    };
  }

  /**
   * Tells the browser handoff page whether the desktop app has exchanged the
   * code it was sent. The page cannot observe the custom-scheme launch itself,
   * so this is the only truthful "signed in" signal it has.
   */
  async getCodeStatus(
    user: User,
    dto: DesktopAuthCodeStatusDto,
  ): Promise<DesktopAuthCodeStatusResult> {
    const userId = user.userId ?? user.id;

    if (!userId) {
      throw new UnauthorizedException('User identity is incomplete');
    }

    // "Try again" re-authorizes with the same PKCE state, so several codes can
    // share it. The desktop app only ever exchanges one of them; if any was
    // used, sign-in succeeded, whichever code the browser issued last.
    // tenant-scope-ignore: keyed by the signed-in user and the hash of their own PKCE state; a desktop code carries no tenant before exchange
    const records = await this.prisma.desktopAuthCode.findMany({
      orderBy: { createdAt: 'desc' },
      where: { stateHash: hashToken(dto.state), userId },
    });

    if (records.some((record) => record.usedAt)) {
      return { status: 'exchanged' };
    }

    const newest = records[0];

    if (!newest || newest.expiresAt <= new Date()) {
      return { status: 'expired' };
    }

    return { status: 'pending' };
  }

  private toDesktopAuthRecord(record: {
    codeChallenge: string;
    expiresAt: Date;
    id: string;
    organizationId: string;
    scopes: string[];
    stateHash: string;
    userEmail: string | null;
    userId: string;
    userName: string | null;
  }): DesktopAuthRecord {
    return {
      codeChallenge: record.codeChallenge,
      expiresAt: record.expiresAt,
      id: record.id,
      organizationId: record.organizationId,
      scopes: record.scopes,
      stateHash: record.stateHash,
      userEmail: record.userEmail ?? undefined,
      userId: record.userId,
      userName: record.userName ?? undefined,
    };
  }

  async exchangeCode(
    dto: ExchangeDesktopAuthCodeDto,
    device?: { ipAddress?: string; userAgent: string },
  ): Promise<DesktopAuthExchangeResult> {
    // tenant-scope-ignore: the one-time code hash is the lookup key; the exchange runs before any tenant is chosen
    const persisted = await this.prisma.desktopAuthCode.findUnique({
      where: { codeHash: hashToken(dto.code) },
    });

    if (!persisted || persisted.usedAt) {
      throw new BadRequestException('Invalid desktop authorization code');
    }

    const record = this.toDesktopAuthRecord(persisted);

    if (record.expiresAt <= new Date()) {
      throw new BadRequestException('Expired desktop authorization code');
    }

    if (!safeEqual(record.stateHash, hashToken(dto.state))) {
      throw new BadRequestException('Invalid desktop authorization state');
    }

    const verifierChallenge = buildCodeChallenge(dto.codeVerifier);
    if (!safeEqual(record.codeChallenge, verifierChallenge)) {
      throw new BadRequestException('Invalid desktop authorization verifier');
    }

    // The admin CLI keeps only the revocable session, so it never receives an
    // API key. `createCode` grants ADMIN to super admins alone.
    if (dto.sessionOnly && !record.scopes.includes(ApiKeyScope.ADMIN)) {
      throw new ForbiddenException('Super admin access required');
    }

    // Better Auth takes its own pooled connection and cannot join a transaction,
    // so the session is created before one opens: waiting for a second
    // connection while holding the first can exhaust the pool.
    // The admin CLI session stays unnamed: that is how it is kept from handing
    // out access (see `isLiveSession`).
    const desktopSession =
      await this.betterAuthService.createDesktopSessionCookie(
        record.userId,
        dto.sessionOnly ? undefined : device,
      );
    if (!desktopSession) {
      throw new ServiceUnavailableException(
        'Better Auth is required to create a desktop session',
      );
    }

    // Claim and key commit together. A failure after the claim rolls it back,
    // so a transient error leaves the app a code it can still present instead
    // of one burned with no credentials behind it. The session is revoked when
    // the exchange does not commit, including when another one claimed first.
    let result: { apiKeyId?: string; response: DesktopAuthExchangeResult };
    try {
      result = await this.prisma.$transaction(async (transaction) => {
        const consumeResult = await transaction.desktopAuthCode.updateMany({
          data: { usedAt: new Date() },
          where: {
            id: record.id,
            organizationId: record.organizationId,
            usedAt: null,
            userId: record.userId,
          },
        });

        if (consumeResult.count !== 1) {
          throw new BadRequestException('Invalid desktop authorization code');
        }

        const exchanged = {
          issuedAt: new Date().toISOString(),
          session: desktopSession.cookie,
          userEmail: record.userEmail,
          userId: record.userId,
          userName: record.userName,
        };

        if (dto.sessionOnly || dto.mobileSession) {
          return { response: { ...exchanged, token: '' } };
        }

        const { apiKey, plainKey } = await this.apiKeysService.createWithKey(
          {
            category: ApiKeyCategory.GENFEEDAI,
            description: 'Auto-generated key for Genfeed Desktop',
            expiresAt: new Date(
              Date.now() + DESKTOP_SESSION_TTL_MS,
            ).toISOString(),
            label: 'Desktop',
            metadata: {
              kind: DESKTOP_SESSION_API_KEY_KIND,
            },
            organizationId: record.organizationId,
            rateLimit: 120,
            scopes: record.scopes,
            userId: record.userId,
          },
          ActionOrigin.UI,
          transaction,
        );
        await transaction.session.update({
          where: { id: desktopSession.sessionId, userId: record.userId },
          data: { desktopApiKeyId: apiKey.id },
        });
        return {
          apiKeyId: apiKey.id,
          response: { ...exchanged, token: plainKey },
        };
      });
    } catch (error: unknown) {
      await this.revokeSessionAfterFailure(desktopSession.token, record.userId);
      throw error;
    }

    if (result.apiKeyId) {
      try {
        await this.apiKeysService.invalidateRotationCaches(
          record.organizationId,
          result.apiKeyId,
          result.apiKeyId,
        );
      } catch (error: unknown) {
        // Best effort: the credentials committed, and a cache failure must not
        // turn the exchange into an error for a code that is now spent.
        this.logger.error(
          'Failed to invalidate API key caches after desktop exchange',
          error,
          { service: AuthDesktopService.name, userId: record.userId },
        );
      }
    }

    return result.response;
  }

  private async revokeSessionAfterFailure(
    sessionToken: string,
    userId: string,
  ): Promise<void> {
    try {
      await this.betterAuthService.revokeDesktopSession(sessionToken);
      this.logger.warn(
        'Revoked Better Auth desktop session after a failed code exchange',
        { service: AuthDesktopService.name, userId },
      );
    } catch (compensationError: unknown) {
      // `LoggerService.error(message, trace, context)` — the thrown value
      // belongs in the trace slot so winston serializes its stack.
      this.logger.error(
        'Failed to revoke Better Auth desktop session',
        compensationError,
        { service: AuthDesktopService.name, userId },
      );
    }
  }
}
