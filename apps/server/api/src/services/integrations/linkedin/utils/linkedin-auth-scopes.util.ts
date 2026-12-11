/** The permission that unlocks `memberCreatorPostAnalytics`. */
export const LINKEDIN_MEMBER_POST_ANALYTICS_SCOPE = 'r_member_postAnalytics';

/**
 * Scopes for a member authorization. The analytics permission is added only on
 * request: LinkedIn grants it to an app with the Community Management API, and
 * refuses the whole authorization for a scope the app lacks.
 */
export function buildLinkedInAuthScopes(
  isMemberAnalyticsRequested = false,
): string[] {
  return [
    'openid',
    'profile',
    'email',
    'w_member_social',
    ...(isMemberAnalyticsRequested
      ? [LINKEDIN_MEMBER_POST_ANALYTICS_SCOPE]
      : []),
  ];
}
