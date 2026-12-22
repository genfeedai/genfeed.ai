import {
  isYoutubeHiddenFrom,
  isYoutubePlatform,
} from '@api/action-origin/youtube-app-only.policy';
import { findHiddenYoutubeCredentialIds } from '@api/action-origin/youtube-app-only.records';
import { readReleaseTargets } from '@api/collections/mcp-approvals/utils/mcp-approval-self-confirm.util';
import type { Prisma } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import { traced } from '@libs/tracing/traced';

/**
 * Tells which stored calls name a YouTube target this caller may not see or
 * decide, by its platform or by its channel. One lookup covers the whole list.
 */
export const findHiddenYoutubeCalls = traced(
  'findHiddenYoutubeCalls',
  async (
    client: Pick<Prisma.TransactionClient, 'credential'>,
    organizationId: string,
    calls: readonly unknown[],
  ): Promise<(args: unknown) => boolean> => {
    if (!isYoutubeHiddenFrom()) return () => false;
    const youtubeCredentialIds = await findHiddenYoutubeCredentialIds(
      client,
      organizationId,
      calls
        .flatMap(readReleaseTargets)
        .map(({ credentialId }) => credentialId)
        .filter((id): id is string => typeof id === 'string' && id !== ''),
    );
    return (args) =>
      readReleaseTargets(args).some(
        ({ credentialId, platform }) =>
          isYoutubePlatform(platform) ||
          (typeof credentialId === 'string' &&
            youtubeCredentialIds.has(credentialId)),
      ) ||
      // Bulk generation names the platforms it writes for.
      (isRecord(args) &&
        Array.isArray(args.platforms) &&
        args.platforms.some(isYoutubePlatform));
  },
);

/** `findHiddenYoutubeCalls` for one call. */
export const isHiddenYoutubeCall = traced(
  'isHiddenYoutubeCall',
  async (
    client: Pick<Prisma.TransactionClient, 'credential'>,
    organizationId: string,
    args: unknown,
  ): Promise<boolean> => {
    const isHidden = await findHiddenYoutubeCalls(client, organizationId, [
      args,
    ]);
    return isHidden(args);
  },
);
