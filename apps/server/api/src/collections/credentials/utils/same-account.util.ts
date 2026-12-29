import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type { Credential } from '@genfeedai/prisma';
import { traced } from '@libs/tracing/traced';

export type AccountIdentity = Pick<
  Credential,
  'brandId' | 'externalId' | 'id' | 'organizationId' | 'platform'
>;

export type SameAccountWhere =
  | { credentialId: string | null }
  | {
      credential: Pick<
        Credential,
        'brandId' | 'externalId' | 'organizationId' | 'platform'
      >;
    };

type CredentialReader = {
  credential: Pick<PrismaService['credential'], 'findFirst'>;
};

/**
 * Matches rows that belong to this account, whichever connection wrote them.
 *
 * Removing an account soft-deletes its credential and connecting it again
 * creates a new one, so earlier posts and conversations keep the removed
 * credential's id. Both rows carry the provider's account id. The match stays
 * inside one organization, brand and platform, and a credential without an
 * account id or a brand matches only its own rows.
 */
export function sameAccountWhere(
  credential: AccountIdentity,
): SameAccountWhere {
  const { brandId, externalId, id, organizationId, platform } = credential;
  return brandId && externalId
    ? { credential: { brandId, externalId, organizationId, platform } }
    : { credentialId: id };
}

function findCredential(
  prisma: CredentialReader,
  organizationId: string,
  credentialId: string,
) {
  return prisma.credential.findFirst({
    // A removed credential still identifies the account.
    where: scopedWhere(organizationId, {
      id: credentialId,
      isDeleted: undefined,
    }),
  });
}

/** {@link sameAccountWhere} for a caller that holds only the credential id. */
export const findSameAccountWhere = traced(
  'findSameAccountWhere',
  async (
    prisma: CredentialReader,
    organizationId: string,
    credentialId: string | null,
  ): Promise<SameAccountWhere> => {
    const credential =
      credentialId &&
      (await findCredential(prisma, organizationId, credentialId));
    return credential ? sameAccountWhere(credential) : { credentialId };
  },
);

/**
 * The credential to act with for a row saved under `credentialId`: itself, or,
 * once it was removed, the connected credential of the same account. Without
 * one the saved id is returned, so the provider call reports the missing
 * connection instead of another account answering.
 */
export const resolveCurrentCredentialId = traced(
  'resolveCurrentCredentialId',
  async (
    prisma: CredentialReader,
    organizationId: string,
    credentialId: string | null,
  ): Promise<string | null> => {
    if (!credentialId) return null;
    const saved = await findCredential(prisma, organizationId, credentialId);
    if (!saved?.isDeleted || !saved.brandId || !saved.externalId) {
      return credentialId;
    }

    const current = await prisma.credential.findFirst({
      select: { id: true },
      where: scopedWhere(organizationId, {
        brandId: saved.brandId,
        externalId: saved.externalId,
        isConnected: true,
        platform: saved.platform,
      }),
    });
    return current?.id ?? credentialId;
  },
);
