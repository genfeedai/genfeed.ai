import { createHash } from 'node:crypto';
import { OAUTH_STATE_TTL_MS } from '@api/collections/credentials/constants/oauth.constants';
import type { CredentialDocument } from '@api/collections/credentials/credential.types';
import { ValidationException } from '@api/exceptions/validation.exception';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  type CredentialPlatform,
  toPrismaCredentialPlatform,
} from '@genfeedai/contracts';
import { traced } from '@libs/tracing/traced';

/**
 * Columns that describe *this connection* rather than *this account*. When a
 * reconnect resolves to an account the brand already holds, these move onto the
 * incumbent row; everything else it owns — label, description, posting times,
 * warm-up state, tags, and every row that foreign-keys to its id — stays put.
 */
const CARRIED_CONNECTION_COLUMNS = [
  'accessToken',
  'accessTokenExpiry',
  'accessTokenSecret',
  'externalBusinessId',
  'externalParentId',
  'grantedScopes',
  'grantedScopesCapturedAt',
  'oauthToken',
  'oauthTokenHash',
  'oauthTokenSecret',
  'refreshToken',
  'refreshTokenExpiry',
  'userId',
  'username',
] as const;

/**
 * What an abandoned pending connection keeps once it is reaped: nothing that
 * could still authenticate against the provider.
 */
const REAPED_PENDING_CREDENTIAL_DATA = {
  accessToken: null,
  accessTokenSecret: null,
  isDeleted: true,
  oauthState: null,
  oauthToken: null,
  oauthTokenHash: null,
  oauthTokenSecret: null,
  refreshToken: null,
} as const;

/**
 * Retire one member's abandoned connect attempts for a brand and platform so
 * they cannot accumulate. Only rows that never reached the provider callback
 * qualify: unidentified, unconnected, and older than the OAuth state TTL.
 */
export const retireStalePendingCredentials = traced(
  'retireStalePendingCredentials',
  async (
    prisma: PrismaService,
    scope: {
      brandId: string;
      organizationId: string;
      platform: CredentialPlatform;
      userId: string;
    },
  ): Promise<void> => {
    const platform = toPrismaCredentialPlatform(scope.platform);

    if (!platform) {
      return;
    }

    await prisma.credential.updateMany({
      data: REAPED_PENDING_CREDENTIAL_DATA,
      where: {
        brandId: scope.brandId,
        externalId: null,
        // A lapsed ads-only Facebook login has a name; an attempt never does.
        externalName: null,
        isConnected: false,
        isDeleted: false,
        organizationId: scope.organizationId,
        platform,
        updatedAt: { lt: new Date(Date.now() - OAUTH_STATE_TTL_MS) },
        userId: scope.userId,
      },
    });
  },
);

export function hashOAuthRequestToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function requireCredentialRelationId(
  value: unknown,
  field: string,
): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new TypeError(`${field} is required to persist a credential`);
  }

  return value;
}

/**
 * Whether signing in again continues this row instead of adding another one: a
 * disconnected row, or a connected one that names no account because its
 * sign-in broke off. An ads-only login has a name and is left alone.
 */
export function canRestartSignIn(
  credential: Pick<
    CredentialDocument,
    'externalId' | 'externalName' | 'isConnected'
  >,
): boolean {
  return (
    !credential.isConnected ||
    (!credential.externalId && !credential.externalName)
  );
}

/** Connection-bearing columns to move onto a surviving incumbent row. */
export function pickCarriedConnectionColumns(
  credential: CredentialDocument,
): Record<string, unknown> {
  const source = credential as unknown as Record<string, unknown>;

  return CARRIED_CONNECTION_COLUMNS.reduce<Record<string, unknown>>(
    (carried, column) => {
      if (source[column] !== undefined) {
        carried[column] = source[column];
      }

      return carried;
    },
    {},
  );
}

/**
 * What a login bound to no account writes: it reads ads as the person and has
 * no channel, so `externalId` stays empty. A row that already holds another
 * account is refused, because clearing it would lose a channel.
 */
export function accountlessConnectionData(
  credential: { externalId?: string | null },
  person: { id: string; name: string },
  connection: Record<string, unknown>,
): Record<string, unknown> {
  if (credential.externalId && credential.externalId !== person.id) {
    throw new ValidationException(
      'This connection already holds an account. Connect again to add another login.',
    );
  }
  return {
    ...connection,
    externalId: null,
    externalName: person.name || person.id,
    isConnected: true,
  };
}
