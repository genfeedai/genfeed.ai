import type { IContentPreview } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import { getPrivateLinkStatusKey } from './concierge-private-link-status';

const NOW = Date.parse('2026-07-01T00:00:00.000Z');
const preview: IContentPreview = {
  createdAt: '2026-06-29T10:00:00.000Z',
  ctaClickCount: 0,
  expiresAt: '2026-07-13T10:00:00.000Z',
  id: 'preview_1',
  items: [],
  updatedAt: '2026-06-29T10:00:00.000Z',
  viewCount: 0,
  warmupAccountId: 'warmup_1',
};

describe('getPrivateLinkStatusKey', () => {
  it('reports what a visitor would get from the link', () => {
    expect(getPrivateLinkStatusKey(preview, false, NOW)).toBe('statusActive');
    expect(
      getPrivateLinkStatusKey(
        { ...preview, expiresAt: '2026-06-30T00:00:00.000Z' },
        false,
        NOW,
      ),
    ).toBe('statusExpired');
    expect(
      getPrivateLinkStatusKey(
        { ...preview, revokedAt: '2026-06-30T00:00:00.000Z' },
        false,
        NOW,
      ),
    ).toBe('statusRevoked');
    expect(
      getPrivateLinkStatusKey(
        { ...preview, claimedAt: '2026-06-30T00:00:00.000Z' },
        true,
        NOW,
      ),
    ).toBe('statusClaimed');
    expect(getPrivateLinkStatusKey(preview, true, NOW)).toBe('statusClosed');
  });
});
