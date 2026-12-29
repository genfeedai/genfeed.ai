import { invitePreviewUrl } from '@data/invite-api';
import { CONTENT_PREVIEW_TOKEN_PATTERN } from '@genfeedai/contracts/constants';
import type { IPublicContentPreview } from '@genfeedai/contracts/interfaces';
import { deserializeResource } from '@helpers/data/json-api/json-api.helper';
import { cache } from 'react';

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
    const response = await fetch(invitePreviewUrl(token), {
      cache: 'no-store',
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
