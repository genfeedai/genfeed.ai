import { readConsentChoice } from '@ui/shell/consent';
import {
  CREDENTIAL_LIKE_RE,
  EMAIL_LIKE_RE,
  EMBEDDED_URL_RE,
  URL_LIKE_RE,
} from './analytics-value-patterns';

/**
 * Who a signup is, so the people who created an account can be followed up.
 * Sent as PostHog person properties, and only for an external account whose
 * visitor has not declined consent.
 */
export interface AnalyticsUserProfile {
  email: string;
  name?: string;
  organizationId?: string;
}

/** The person keys the `before_send` scrub lets through `$set`, and only there. */
const PERSON_PROFILE_KEYS = ['email', 'name', 'organization_id'] as const;
const PERSON_PROFILE_EVENTS = new Set(['$identify', '$set']);
const MAX_PERSON_EMAIL_LENGTH = 254;
const MAX_PERSON_TEXT_LENGTH = 120;

function isPersonProfileValue(
  key: string,
  value: unknown,
): value is string {
  if (typeof value !== 'string') {
    return false;
  }
  if (key === 'email') {
    return value.length <= MAX_PERSON_EMAIL_LENGTH && EMAIL_LIKE_RE.test(value);
  }
  const trimmed = value.trim();
  return (
    trimmed.length > 0 &&
    trimmed.length <= MAX_PERSON_TEXT_LENGTH &&
    !EMAIL_LIKE_RE.test(trimmed) &&
    !URL_LIKE_RE.test(trimmed) &&
    !EMBEDDED_URL_RE.test(trimmed) &&
    !CREDENTIAL_LIKE_RE.test(trimmed)
  );
}

/** A visitor who pressed Decline keeps the opaque id and nothing else. */
function hasDeclinedConsent(): boolean {
  if (typeof document === 'undefined') {
    return false;
  }
  return readConsentChoice(document.cookie) === 'denied';
}

/**
 * The person properties for an identify: only for an external account, and
 * never for a visitor who declined. Undefined keeps the id-only identify.
 */
export function personProfileFor(identity: {
  isInternal: boolean;
  profile?: AnalyticsUserProfile;
}): Record<string, string> | undefined {
  const profile = identity.profile;
  if (!profile || identity.isInternal || hasDeclinedConsent()) {
    return undefined;
  }
  const properties: Record<string, string> = {};
  if (isPersonProfileValue('email', profile.email)) {
    properties.email = profile.email;
  }
  if (profile.name && isPersonProfileValue('name', profile.name)) {
    properties.name = profile.name.trim();
  }
  if (
    profile.organizationId &&
    isPersonProfileValue('organization_id', profile.organizationId)
  ) {
    properties.organization_id = profile.organizationId;
  }
  return Object.keys(properties).length > 0 ? properties : undefined;
}

/**
 * Splits the person `$set` of an event into the profile keys allowed through and
 * the rest. Email, name and organization id are the one narrow exception to the
 * scrub, and only on the events that set a person; the rest still goes through
 * the recursive scrub, so an `email` anywhere else is dropped.
 */
export function splitPersonProfile(
  eventName: string | undefined,
  set: Record<string, unknown>,
): { kept: Record<string, string>; rest: Record<string, unknown> } {
  const kept: Record<string, string> = {};
  const rest: Record<string, unknown> = { ...set };
  const canCarryProfile =
    eventName !== undefined && PERSON_PROFILE_EVENTS.has(eventName);
  for (const key of PERSON_PROFILE_KEYS) {
    const value = set[key];
    delete rest[key];
    if (canCarryProfile && isPersonProfileValue(key, value)) {
      kept[key] = key === 'email' ? value : value.trim();
    }
  }
  return { kept, rest };
}
