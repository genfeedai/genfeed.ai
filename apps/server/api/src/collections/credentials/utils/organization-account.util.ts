import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { toPrismaCredentialPlatform } from '@genfeedai/contracts';
import { runAcrossBrands } from '@libs/prisma/brand-limit.context';
import { traced } from '@libs/tracing/traced';

const LEADING_AT_SIGN_PATTERN = /^@/;

/** Who wrote something, as the platform reports it. */
export type PlatformAuthor = {
  externalId?: string | null;
  handle?: string | null;
};

/**
 * Tells whether an author is one of the organization's own connected accounts,
 * whichever brand it belongs to. No automation answers those: two brands that
 * both reply automatically would otherwise answer each other in public.
 *
 * A disconnected account does not count: Genfeed cannot reply from it.
 *
 * It looks past the caller's brands on purpose and gives back only yes or no.
 */
export const loadOrganizationAccountCheck = traced(
  'loadOrganizationAccountCheck',
  async (
    prisma: { credential: Pick<PrismaService['credential'], 'findMany'> },
    organizationId: string,
    platform: string,
  ): Promise<(author: PlatformAuthor) => boolean> => {
    const credentialPlatform = toPrismaCredentialPlatform(platform);
    if (!credentialPlatform) return () => false;

    const accounts = await runAcrossBrands(() =>
      // sql-risk-audit: ignore unbounded-read -- one platform's connected accounts of one organization, and a cut list would let a reply loop start
      prisma.credential.findMany({
        select: { externalHandle: true, externalId: true, username: true },
        where: scopedWhere(organizationId, {
          isConnected: true,
          platform: credentialPlatform,
        }),
      }),
    );
    const ids = new Set(accounts.map((account) => account.externalId));
    const handles = new Set(
      accounts.flatMap((account) => [
        normalizeHandle(account.externalHandle),
        normalizeHandle(account.username),
      ]),
    );

    return ({ externalId, handle }) => {
      const authorHandle = normalizeHandle(handle);
      return (
        // LinkedIn names an author by URN (`urn:li:person:<id>`) and the
        // account by its bare id.
        (Boolean(externalId) &&
          (ids.has(externalId ?? null) ||
            ids.has(externalId?.split(':').at(-1) ?? null))) ||
        (authorHandle !== '' && handles.has(authorHandle))
      );
    };
  },
);

function normalizeHandle(handle: string | null | undefined): string {
  return (
    handle?.trim().replace(LEADING_AT_SIGN_PATTERN, '').toLowerCase() ?? ''
  );
}
