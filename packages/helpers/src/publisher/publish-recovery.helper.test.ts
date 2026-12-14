import { describe, expect, it } from 'vitest';
import { publishRecovery } from './publish-recovery.helper';

describe('manual publish recovery', () => {
  it.each([
    ['duplicate_content', 'fixDuplicate'],
    ['content_rejected', 'fixContent'],
    ['media_rejected', 'fixContent'],
    ['x_quoted_post_unavailable', 'fixContent'],
    ['x_quote_refused', 'fixManual'],
    ['provider_credits_depleted', 'fixQuota'],
    ['quota_exceeded', 'fixQuota'],
    ['x_posting_insufficient_credits', 'fixCredits'],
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
    { code: 'provider_timeout', isRetryable: true },
  ])('keeps manual retry for %j', (error) => {
    expect(publishRecovery(error)).toBeNull();
  });
});
