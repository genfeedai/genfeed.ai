import type { IOrganizationAppsReport } from '@genfeedai/contracts/interfaces';
import { describe, expect, it } from 'vitest';
import { buildAdminFlagAudience } from './admin-flag-audience';

const report = {
  generatedAt: '2026-12-01T00:00:00.000Z',
  organizations: [
    {
      apps: {},
      id: 'org-preview',
      isReleasePreviewEnabled: true,
      label: 'Preview Org',
      releasedItemIds: [],
      slug: 'preview',
      subscriptionTier: null,
    },
    {
      apps: {},
      id: 'org-opened',
      isReleasePreviewEnabled: false,
      label: 'Opened Org',
      releasedItemIds: ['turbo'],
      slug: 'opened',
      subscriptionTier: null,
    },
    {
      apps: {},
      id: 'org-other',
      isReleasePreviewEnabled: false,
      label: 'Other Org',
      releasedItemIds: ['motion'],
      slug: 'other',
      subscriptionTier: null,
    },
  ],
  pagination: { limit: 100, page: 1, pages: 1, total: 42 },
  releaseFlags: {},
} as unknown as IOrganizationAppsReport;

describe('buildAdminFlagAudience', () => {
  it('lists preview organizations and the ones this item is opened for', () => {
    expect(
      buildAdminFlagAudience(report, {
        depth: 0,
        enabledKey: 'turbo',
        flagKey: 'turbo',
        releaseKey: 'release_turbo',
      }),
    ).toEqual({
      organizationCount: 42,
      previewOrganizations: [
        { id: 'org-preview', label: 'Preview Org', reason: 'preview' },
        { id: 'org-opened', label: 'Opened Org', reason: 'opened' },
      ],
    });
  });

  it('counts only release preview for a flag with no release item', () => {
    expect(
      buildAdminFlagAudience(report, {
        depth: 0,
        enabledKey: 'studio',
        flagKey: 'studio',
      }).previewOrganizations,
    ).toEqual([{ id: 'org-preview', label: 'Preview Org', reason: 'preview' }]);
  });
});
