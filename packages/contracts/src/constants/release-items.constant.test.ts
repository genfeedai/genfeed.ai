import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PLATFORM_FLAGS,
  parsePlatformFlags,
} from './feature-flags.constant';
import {
  getReleaseFlagKey,
  isReleaseItemVisible,
  PLATFORM_RELEASE_FLAG_KEYS,
} from './release-items.constant';

const CLOUD = { hasOrganizationBilling: true, isReleasePreviewEnabled: false };

describe('release items', () => {
  it('stores each release as a release_<id> platform flag', () => {
    expect(getReleaseFlagKey('motion')).toBe('release_motion');
    expect(PLATFORM_RELEASE_FLAG_KEYS).toContain('release_campaigns');
    expect(PLATFORM_RELEASE_FLAG_KEYS).toEqual(
      expect.arrayContaining(['release_storyboard']),
    );
  });

  it('defaults every release to preview-only, unlike module flags', () => {
    expect(DEFAULT_PLATFORM_FLAGS.release_motion).toBe(false);
    expect('release_playground' in DEFAULT_PLATFORM_FLAGS).toBe(false);
    expect(DEFAULT_PLATFORM_FLAGS.release_storyboard).toBe(false);
    expect('release_agent' in DEFAULT_PLATFORM_FLAGS).toBe(false);
    expect(DEFAULT_PLATFORM_FLAGS.motion).toBe(true);
    const parsed = parsePlatformFlags({
      release_turbo: true,
      release_clipper: 'yes',
      studio: false,
    });
    expect(parsed.release_turbo).toBe(true);
    expect(parsed.release_clipper).toBe(false);
    expect(parsed.release_motion).toBe(false);
    expect(parsed.studio).toBe(false);
    expect(parsed.library).toBe(true);
  });

  it('shows a cloud organization only what an operator released', () => {
    expect(isReleaseItemVisible('motion', CLOUD, {})).toBe(false);
    expect(
      isReleaseItemVisible('motion', CLOUD, { release_motion: true }),
    ).toBe(true);
    expect(
      isReleaseItemVisible('motion', CLOUD, { release_motion: 'true' }),
    ).toBe(false);
  });

  it('opens only the items granted to one organization', () => {
    const granted = { ...CLOUD, releasedItemIds: ['motion'] };
    expect(isReleaseItemVisible('motion', granted, {})).toBe(true);
    expect(isReleaseItemVisible('clipper', granted, {})).toBe(false);
    expect(
      isReleaseItemVisible(
        'clipper',
        { ...CLOUD, releasedItemIds: 'clipper' },
        {},
      ),
    ).toBe(false);
  });

  it('shows everything on release preview and self-hosted', () => {
    expect(
      isReleaseItemVisible(
        'campaigns',
        { hasOrganizationBilling: true, isReleasePreviewEnabled: true },
        {},
      ),
    ).toBe(true);
    expect(
      isReleaseItemVisible('campaigns', { hasOrganizationBilling: false }, {}),
    ).toBe(true);
  });

  it.each([['storyboard']])(
    'hides %s from a cloud organization until it is released',
    (itemId) => {
      expect(isReleaseItemVisible(itemId, CLOUD, {})).toBe(false);
      expect(
        isReleaseItemVisible(itemId, CLOUD, { [`release_${itemId}`]: true }),
      ).toBe(true);
      expect(
        isReleaseItemVisible(
          itemId,
          { ...CLOUD, isReleasePreviewEnabled: true },
          {},
        ),
      ).toBe(true);
      expect(
        isReleaseItemVisible(itemId, { hasOrganizationBilling: false }, {}),
      ).toBe(true);
    },
  );

  it('never gates ids outside the release catalog', () => {
    expect(isReleaseItemVisible('library', CLOUD, {})).toBe(true);
    expect(isReleaseItemVisible('playground', CLOUD, {})).toBe(true);
    expect(isReleaseItemVisible('agent', CLOUD, {})).toBe(true);
  });

  it('hides everything while organization settings are unknown', () => {
    expect(isReleaseItemVisible('storyboard', null, {})).toBe(false);
    expect(
      isReleaseItemVisible(
        'motion',
        { hasOrganizationBilling: 'true' },
        { release_motion: true },
      ),
    ).toBe(false);
  });
});
