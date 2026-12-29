import { BETTER_AUTH_STRATEGY_NAME } from '@api/auth/better-auth/better-auth.constants';
import { BetterAuthService } from '@api/auth/better-auth/better-auth.service';
import { BetterAuthIdentityResolverService } from '@api/auth/better-auth/services/better-auth-identity-resolver.service';
import type { AuthenticatedUser } from '@api/auth/interfaces/authenticated-user.interface';
import { parseAuthorizationHeader } from '@libs/auth/authorization-header';
import { Traced } from '@libs/tracing/traced';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import type { Request } from 'express';
import { Strategy } from 'passport-custom';

const LEGACY_OBJECT_ID_PATTERN = /^[0-9a-f]{24}$/i;

/**
 * Passport strategy validating first-party Better Auth JWTs (epic #735).
 *
 * Verifies the bearer JWT (in-process; the API is the issuer + JWKS publisher),
 * then resolves the genfeed identity from the existing tables and shapes the
 * result as the same request user object the rest of the app expects, so
 * `RequestContextMiddleware` and downstream guards consume it unchanged.
 */
@Traced()
@Injectable()
export class BetterAuthStrategy extends PassportStrategy(
  Strategy,
  BETTER_AUTH_STRATEGY_NAME,
) {
  constructor(
    private readonly betterAuthService: BetterAuthService,
    private readonly identityResolver: BetterAuthIdentityResolverService,
  ) {
    super();
  }

  async validate(req: Request): Promise<AuthenticatedUser | null> {
    if (!this.betterAuthService.isEnabled) {
      return null;
    }

    const parsed = parseAuthorizationHeader(req.headers.authorization);
    if (parsed?.normalizedScheme !== 'bearer' || !parsed.token) {
      throw new UnauthorizedException('No token provided');
    }
    const token = parsed.token;

    const claims = await this.betterAuthService.verifyToken(token);
    if (LEGACY_OBJECT_ID_PATTERN.test(claims.sub)) {
      throw new UnauthorizedException('Legacy user subject is not accepted');
    }
    const identity = await this.identityResolver.resolve(claims.sub);
    if (!identity.userId || !identity.organizationId || !identity.brandId) {
      throw new UnauthorizedException(
        'Unable to resolve a complete account identity',
      );
    }

    return {
      brandId: identity.brandId,
      emailAddresses: claims.email
        ? [{ emailAddress: claims.email, id: claims.sub }]
        : [],
      firstName: claims.name ?? null,
      id: claims.sub,
      sessionId: claims.sid,
      isSuperAdmin: identity.isSuperAdmin,
      lastName: null,
      organizationId: identity.organizationId,
      userId: identity.userId,
    };
  }
}
