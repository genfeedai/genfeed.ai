import { invitePreviewUrl } from '@data/invite-api';
import {
  CONTENT_PREVIEW_TOKEN_PATTERN,
  WEBSITE_TOKEN_HEADER,
  WEBSITE_VISITOR_IP_HEADER,
} from '@genfeedai/contracts/constants';
import type { IPublicContentPreview } from '@genfeedai/contracts/interfaces';
import { deserializeResource } from '@helpers/data/json-api/json-api.helper';
import { headers } from 'next/headers';
import { cache } from 'react';

/**
 * Names the reader to the API, whose read limit would otherwise be shared by
 * everyone this server renders for. The last forwarded address is the one the
 * host itself saw.
 */
async function readerHeaders(): Promise<Record<string, string> | undefined> {
  const secret = process.env.GENFEEDAI_REVALIDATE_TOKEN;
  if (!secret) return undefined;
  const ip = (await headers())
    .get('x-forwarded-for')
    ?.split(',')
    .at(-1)
    ?.trim();
  return ip
    ? { [WEBSITE_TOKEN_HEADER]: secret, [WEBSITE_VISITOR_IP_HEADER]: ip }
    : undefined;
}

/**
 * What a private link shows, read again on every request: the answer changes
 * the moment the link is revoked, and media URLs are signed for a short time.
 * Null is the one answer for every dead link, including a right token under the
 * wrong handle. A failed request throws, so an outage never reads as a dead
 * link. No error names the address: it carries the token.
 */
export const getInvitePreview = cache(
  async (
    handle: string,
    token: string,
  ): Promise<IPublicContentPreview | null> => {
    if (!CONTENT_PREVIEW_TOKEN_PATTERN.test(token)) return null;
    const reader = await readerHeaders();
    const response = await fetch(invitePreviewUrl(token), {
      cache: 'no-store',
      ...(reader ? { headers: reader } : {}),
    });
    if (response.status === 404) return null;
    if (!response.ok) {
      throw new Error(`Private page read failed (${response.status})`);
    }
    const preview = deserializeResource<IPublicContentPreview>(
      await response.json(),
    );
    return preview.handle.toLowerCase() === handle.toLowerCase()
      ? preview
      : null;
  },
);
