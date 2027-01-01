const LEGACY_X_DUPLICATE =
  /not allowed to create a Tweet with duplicate content/i;

const LEGACY_TIKTOK_PRIVACY =
  /privacy status is not available for this TikTok account/i;

/**
 * Older posts stored a refused TikTok privacy status as rejected content.
 * Nothing was sent, and booking checks the status again, so the owner may pick
 * another one and book the post again.
 */
export function isLegacyTikTokPrivacyRefusal(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    error.code === 'content_rejected' &&
    'message' in error &&
    typeof error.message === 'string' &&
    LEGACY_TIKTOK_PRIVACY.test(error.message)
  );
}

/**
 * A provider's automatic retry budget can be exhausted even when a manual
 * attempt is safe. Only known blockers require a fix before resubmission.
 */
export function publishRecovery(error: unknown) {
  if (!error || typeof error !== 'object' || !('code' in error)) return null;
  switch (error.code) {
    case '403':
      // Older X targets stored the HTTP status instead of the provider code.
      if (
        'message' in error &&
        typeof error.message === 'string' &&
        LEGACY_X_DUPLICATE.test(error.message)
      )
        return 'fixDuplicate';
      return null;
    case 'duplicate_content':
      return 'fixDuplicate';
    case 'content_rejected':
      return isLegacyTikTokPrivacyRefusal(error) ? null : 'fixContent';
    case 'channel_target_invalid':
    case 'media_rejected':
    case 'x_quoted_post_unavailable':
      return 'fixContent';
    case 'credential_not_found':
    case 'credential_reconnect_required':
    case 'credential_missing_permission_scope':
    case 'channel_disconnected':
    case 'token_must_refresh':
      return 'fixConnection';
    case 'publishing_payment_required':
    case 'x_posting_insufficient_credits':
      return 'fixCredits';
    // The account Genfeed publishes through, not the owner's own limit.
    case 'provider_credits_depleted':
      return 'fixProvider';
    case 'quota_exceeded':
      return 'fixQuota';
    case 'x_quote_refused':
      return 'fixManual';
    case 'parent_failed':
      return 'fixParent';
    default:
      return null;
  }
}
