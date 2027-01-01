import { describe, expect, it } from 'vitest';
import { publishRecovery } from './publish-recovery.helper';

describe('manual publish recovery', () => {
  it.each([
    ['duplicate_content', 'fixDuplicate'],
    ['channel_target_invalid', 'fixContent'],
    ['content_rejected', 'fixContent'],
    ['media_rejected', 'fixContent'],
    ['x_quoted_post_unavailable', 'fixContent'],
    ['x_quote_refused', 'fixManual'],
    ['provider_credits_depleted', 'fixProvider'],
    ['quota_exceeded', 'fixQuota'],
    ['publishing_payment_required', 'fixCredits'],
    ['x_posting_insufficient_credits', 'fixCredits'],
    ['credential_not_found', 'fixConnection'],
    ['credential_reconnect_required', 'fixConnection'],
    ['credential_missing_permission_scope', 'fixConnection'],
    ['channel_disconnected', 'fixConnection'],
    ['token_must_refresh', 'fixConnection'],
    ['parent_failed', 'fixParent'],
  ])('gives a specific next step for %s', (code, fix) => {
    expect(publishRecovery({ code, isRetryable: false })).toBe(fix);
  });
  it.each([
    null,
    undefined,
    'bad data',
    { code: '403', message: 'Forbidden' },
    { code: 'rate_limited', isRetryable: false },
    { code: 'provider_error', isRetryable: false },
    { code: 'provider_refused', isRetryable: false },
    { code: 'provider_timeout', isRetryable: true },
    { code: 'tiktok_settings_rejected', isRetryable: false },
    {
      code: 'content_rejected',
      message: 'This privacy status is not available for this TikTok account.',
    },
  ])('keeps manual retry for %j', (error) => {
    expect(publishRecovery(error)).toBeNull();
  });
});
