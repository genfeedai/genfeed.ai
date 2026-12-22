import type { Agent as HttpsAgent } from 'node:https';
import {
  assertSafeWebhookEndpoint,
  createPinnedWebhookAgent,
  type ValidatedWebhookEndpoint,
  WebhookEndpointValidationError,
} from '@api/services/webhook-client/webhook-endpoint.validator';
import { BadRequestException } from '@nestjs/common';

const LINE_BREAK_CHAR_PATTERN = /[\r\n]/;

const REFUSED_DESTINATION_MESSAGE =
  'webhookUrl must target a public address without credentials; private or reserved IP addresses are not permitted';

/**
 * HTTPS-only form of the webhook endpoint rule, with HTTP errors for the routes
 * that accept a user-supplied URL.
 *
 * Blocks:
 *  - Non-HTTPS schemes
 *  - Embedded credentials
 *  - RFC 1918 private ranges: 10/8, 172.16/12, 192.168/16
 *  - Loopback: 127/8, ::1
 *  - Link-local (AWS metadata): 169.254/16, fe80::/10
 *  - Unspecified: 0/8
 *  - ULA IPv6: fc00::/7
 *  - Multicast: 224/4, ff00::/8
 */

/** Blocked header names (lowercase) that can be used for header injection or credential leakage. */
export const BLOCKED_WEBHOOK_HEADERS: ReadonlySet<string> = new Set([
  'host',
  'authorization',
  'cookie',
  'set-cookie',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
  'via',
  'forwarded',
]);

/**
 * The hostname did not resolve. Distinct from a refused (private or reserved)
 * address so a connect form can say "check the address for typos" instead of
 * "this address is not allowed".
 */
export class WebhookUrlUnresolvableException extends BadRequestException {
  constructor() {
    super(
      'webhookUrl hostname could not be resolved — please provide a valid public endpoint',
    );
  }
}

async function resolveSafeWebhookUrl(
  url: string,
): Promise<ValidatedWebhookEndpoint> {
  let parsed: URL;

  try {
    parsed = new URL(url);
  } catch {
    throw new BadRequestException('webhookUrl is not a valid URL');
  }

  if (parsed.protocol !== 'https:') {
    throw new BadRequestException(
      'webhookUrl must use HTTPS — HTTP endpoints are not permitted',
    );
  }

  if (parsed.username || parsed.password) {
    throw new BadRequestException(REFUSED_DESTINATION_MESSAGE);
  }

  try {
    return await assertSafeWebhookEndpoint(parsed.href);
  } catch (error: unknown) {
    if (error instanceof WebhookEndpointValidationError) {
      throw new BadRequestException(REFUSED_DESTINATION_MESSAGE);
    }
    throw new WebhookUrlUnresolvableException();
  }
}

/**
 * Validates a user-supplied webhook URL for SSRF safety.
 *
 * - Requires HTTPS scheme.
 * - Resolves the hostname via DNS and blocks private/reserved IP ranges.
 * - Throws `BadRequestException` with a descriptive message on failure.
 */
export async function assertSafeWebhookUrl(url: string): Promise<void> {
  await resolveSafeWebhookUrl(url);
}

export async function createSafeWebhookHttpsAgent(
  url: string,
): Promise<HttpsAgent> {
  // The endpoint is https by now, so the pinned agent is an HttpsAgent.
  return createPinnedWebhookAgent(
    await resolveSafeWebhookUrl(url),
  ) as HttpsAgent;
}

/**
 * Validates user-supplied webhook headers and strips or rejects forbidden ones.
 *
 * Blocks headers that could be used for host spoofing, credential injection,
 * or proxy bypass. Returns the sanitised subset that is safe to forward.
 *
 * Throws `BadRequestException` if a blocked header is present.
 */
export function assertSafeWebhookHeaders(
  headers: Record<string, string> | undefined,
): Record<string, string> {
  if (!headers) {
    return {};
  }

  for (const key of Object.keys(headers)) {
    if (BLOCKED_WEBHOOK_HEADERS.has(key.toLowerCase())) {
      throw new BadRequestException(
        `webhookHeaders must not contain the '${key}' header`,
      );
    }

    if (
      LINE_BREAK_CHAR_PATTERN.test(key) ||
      LINE_BREAK_CHAR_PATTERN.test(headers[key])
    ) {
      throw new BadRequestException(
        `webhookHeaders contains an invalid header value with line-break characters`,
      );
    }
  }

  return headers;
}
