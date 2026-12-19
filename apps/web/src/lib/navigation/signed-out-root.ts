import { getDeploymentFromRequestHost } from '@genfeedai/config/deployment';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type { NextRequest } from 'next/server';

/**
 * Only a bare `/` on Genfeed Cloud opens the signed-out page. A query means the
 * visit has a destination or a sign-in error, which the login page handles.
 */
export function isPlainCloudRootVisit(req: NextRequest): boolean {
  return (
    req.nextUrl.pathname === APP_ROUTES.ROOT &&
    !req.nextUrl.search &&
    getDeploymentFromRequestHost(
      req.headers.get('x-forwarded-host') ?? req.headers.get('host'),
    ) === 'cloud'
  );
}
