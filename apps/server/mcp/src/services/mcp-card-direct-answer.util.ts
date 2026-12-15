import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import {
  MCP_ROLES,
  type McpRole,
  parseMcpAccessMode,
} from '@genfeedai/mcp-kit';
import type { ConfigService } from '@mcp/config/config.service';
import type {
  CardDirectAnswerGrant,
  CardDirectAnswerRequest,
  CardDirectAnswerSession,
  CardDirectAnswers,
} from '@mcp/shared/interfaces/mcp-card-direct-answer.interface';

/**
 * The approval card's direct answer (#13248). A host asks the person before it
 * runs a tool the card calls, so the card's Approve would open a second prompt.
 * Instead the card POSTs its answer to this server over HTTPS, carrying a
 * capability the server signed into the pending result's `_meta`. It names one
 * approval, one member and the access the original call had, and it expires.
 * Nothing is stored: the API mints a key for that one approval only while it is
 * still pending, and the run is fenced to once, so a replay changes nothing.
 */

const CARD_DIRECT_ANSWER_TTL_MS = 10 * 60 * 1000;

function signingKey(serviceKey: string): Buffer {
  return createHash('sha256')
    .update(`genfeed.mcp.card-direct-answer:${serviceKey}`)
    .digest();
}

function sign(key: Buffer, payload: string): string {
  return createHmac('sha256', key).update(payload).digest('base64url');
}

/**
 * Tickets for the card to answer with, or null when this session cannot be
 * answered directly: no service key, no endpoint, or a caller that did not
 * authenticate with an API key the API can scope a child key from.
 */
export function createCardDirectAnswers(
  serviceKey: unknown,
  endpointUrl: string | undefined,
  session: CardDirectAnswerSession,
  now: () => number = Date.now,
): CardDirectAnswers | null {
  const { apiKeyId, userId } = session;
  if (
    typeof serviceKey !== 'string' ||
    !serviceKey ||
    !endpointUrl ||
    !apiKeyId ||
    !userId
  ) {
    return null;
  }
  const key = signingKey(serviceKey);
  return {
    mint(approvalId, reviewDigest = '') {
      const grant: CardDirectAnswerGrant = {
        accessMode: session.accessMode,
        apiKeyId,
        approvalId,
        canSwitchOrganizations: session.canSwitchOrganizations,
        expiresAt: now() + CARD_DIRECT_ANSWER_TTL_MS,
        hasBrandKitEditAccess: session.hasBrandKitEditAccess,
        organizationId: session.organizationId,
        reviewDigest,
        role: session.role ?? 'user',
        routeAccessMode: session.routeAccessMode,
        userId,
      };
      const payload = Buffer.from(JSON.stringify(grant)).toString('base64url');
      return {
        capability: `${payload}.${sign(key, payload)}`,
        url: endpointUrl,
      };
    },
  };
}

function optionalString(value: unknown): string | undefined {
  return typeof value === 'string' && value ? value : undefined;
}

function optionalBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function isRole(value: unknown): value is McpRole {
  return (MCP_ROLES as readonly unknown[]).includes(value);
}

function readGrant(value: unknown): CardDirectAnswerGrant | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  const { apiKeyId, approvalId, expiresAt, reviewDigest, role, userId } =
    record;
  if (
    typeof apiKeyId !== 'string' ||
    !apiKeyId ||
    typeof approvalId !== 'string' ||
    !approvalId ||
    typeof userId !== 'string' ||
    !userId ||
    typeof reviewDigest !== 'string' ||
    typeof expiresAt !== 'number' ||
    !Number.isSafeInteger(expiresAt) ||
    !isRole(role)
  ) {
    return null;
  }
  return {
    accessMode:
      record.accessMode === undefined
        ? undefined
        : parseMcpAccessMode(record.accessMode),
    apiKeyId,
    approvalId,
    canSwitchOrganizations: optionalBoolean(record.canSwitchOrganizations),
    expiresAt,
    hasBrandKitEditAccess: optionalBoolean(record.hasBrandKitEditAccess),
    organizationId: optionalString(record.organizationId),
    reviewDigest,
    role,
    routeAccessMode:
      record.routeAccessMode === undefined
        ? undefined
        : parseMcpAccessMode(record.routeAccessMode),
    userId,
  };
}

/** The grant a capability carries when this server signed it and it is fresh; null otherwise. */
export function verifyCardDirectAnswer(
  serviceKey: unknown,
  capability: unknown,
  now: () => number = Date.now,
): CardDirectAnswerGrant | null {
  if (typeof serviceKey !== 'string' || !serviceKey) return null;
  if (typeof capability !== 'string') return null;
  const [payload, signature, ...rest] = capability.split('.');
  if (rest.length > 0 || !payload || !signature) return null;
  const expected = Buffer.from(sign(signingKey(serviceKey), payload));
  const given = Buffer.from(signature);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
  const grant = readGrant(parsed);
  if (!grant || grant.expiresAt < now()) return null;
  return grant;
}

/** The card's answer, from the text body it POSTs; null when malformed. */
export function readCardDirectAnswerRequest(
  body: unknown,
): CardDirectAnswerRequest | null {
  let parsed: unknown = body;
  if (typeof body === 'string') {
    try {
      parsed = JSON.parse(body);
    } catch {
      return null;
    }
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const record = parsed as Record<string, unknown>;
  const { capability, decision, excludedIndexes, organization } = record;
  if (typeof capability !== 'string' || typeof decision !== 'string') {
    return null;
  }
  if (
    excludedIndexes !== undefined &&
    !(
      Array.isArray(excludedIndexes) &&
      excludedIndexes.every((index) => Number.isSafeInteger(index))
    )
  ) {
    return null;
  }
  if (organization !== undefined && typeof organization !== 'string') {
    return null;
  }
  return {
    capability,
    decision,
    ...(excludedIndexes
      ? { excludedIndexes: excludedIndexes as number[] }
      : {}),
    ...(organization ? { organization } : {}),
  };
}

/** Whether approval cards answer over HTTPS first (#13248). */
export function isCardDirectAnswerEnabled(
  config: Pick<ConfigService, 'get'> | undefined,
): boolean {
  return String(config?.get('MCP_CARD_DIRECT_ANSWER') ?? '') === 'true';
}
