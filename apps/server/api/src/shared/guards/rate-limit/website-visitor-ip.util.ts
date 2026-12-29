import type { IncomingHttpHeaders } from 'node:http';
import { isIP } from 'node:net';
import { isMatchingSecret } from '@api/helpers/utils/secret-compare/secret-compare.util';
import {
  WEBSITE_TOKEN_HEADER,
  WEBSITE_VISITOR_IP_HEADER,
} from '@genfeedai/contracts/constants';

/**
 * The reader the website is rendering for. Undefined unless the caller proves
 * it is the website, so nobody else can choose the address it is counted by.
 */
export function resolveWebsiteVisitorIp(
  headers: IncomingHttpHeaders,
  secret: string | undefined,
): string | undefined {
  const provided = headers[WEBSITE_TOKEN_HEADER];
  const visitor = headers[WEBSITE_VISITOR_IP_HEADER];
  if (typeof provided !== 'string' || !isMatchingSecret(secret, provided)) {
    return undefined;
  }
  return typeof visitor === 'string' && isIP(visitor) ? visitor : undefined;
}
