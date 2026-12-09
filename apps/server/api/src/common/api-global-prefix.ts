import { RequestMethod } from '@nestjs/common';

export const API_GLOBAL_PREFIX = 'v1';

/**
 * Every API route lives under `/v1` except the lifecycle email unsubscribe
 * link. Sent emails carry `${apiUrl}/lifecycle-emails/unsubscribe?token=...`
 * (no `/v1`), so the route has to stay reachable there for emails already
 * delivered.
 */
export const API_GLOBAL_PREFIX_OPTIONS = {
  exclude: [
    { method: RequestMethod.GET, path: 'lifecycle-emails/unsubscribe' },
  ],
};
