import type { AnalyticsUserIdentity } from './posthog-client';

const INTERNAL_EMAIL_DOMAIN = '@genfeed.ai';

interface AnalyticsIdentitySource {
  fullName: string | null;
  id: string;
  primaryEmailAddress: { emailAddress: string | null } | null;
}

/**
 * The one place an identify is built, so every shell sends the same person:
 * the canonical id, the internal marker, and the signup email, name and
 * organization id the sales follow-up needs (#12105).
 */
export function buildAnalyticsIdentity(
  user: AnalyticsIdentitySource,
  organizationId?: string,
): AnalyticsUserIdentity {
  const email = user.primaryEmailAddress?.emailAddress?.trim() ?? '';
  const isInternal = email.toLowerCase().endsWith(INTERNAL_EMAIL_DOMAIN);

  return {
    id: user.id,
    isInternal,
    profile: email
      ? {
          email,
          name: user.fullName?.trim() || undefined,
          organizationId: organizationId || undefined,
        }
      : undefined,
  };
}
