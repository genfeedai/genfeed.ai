/* @vitest-environment jsdom */

import AnalyticsBrandDetailRoute from '@app/(protected)/[orgSlug]/[brandSlug]/analytics/brands/[id]/AnalyticsBrandDetailRoute';
import AnalyticsBrandPlatformDetailRoute from '@app/(protected)/[orgSlug]/[brandSlug]/analytics/brands/[id]/platforms/[platform]/AnalyticsBrandPlatformDetailRoute';
import DiscoveryTrendDetailRoute from '@app/(protected)/[orgSlug]/[brandSlug]/discovery/trends/[id]/DiscoveryTrendDetailRoute';
import IssueDetailRoute from '@app/(protected)/[orgSlug]/[brandSlug]/workspace/tasks/[id]/IssueDetailRoute';
import OrgAnalyticsBrandDetailRoute from '@app/(protected)/[orgSlug]/~/analytics/brands/[id]/OrgAnalyticsBrandDetailRoute';
import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';

const navigation = vi.hoisted(() => ({
  params: {} as Record<string, string>,
}));
const openedIds = vi.hoisted((): string[] => []);

vi.mock('next/navigation', () => ({ useParams: () => navigation.params }));
vi.mock(
  '@/components/shell/workspace-frame-skeleton/WorkspacePagePending',
  () => ({ default: () => <p>Loading page</p> }),
);
vi.mock('@/features/trends/detail/trend-detail', () => ({
  default: ({ trendId }: { trendId: string }) => {
    openedIds.push(trendId);
    return <p>Opened {trendId}</p>;
  },
}));
vi.mock('@/features/analytics/brand-overview/analytics-brand-overview', () => ({
  default: ({ brandId }: { brandId: string }) => {
    openedIds.push(brandId);
    return <p>Opened {brandId}</p>;
  },
}));
vi.mock(
  '@/features/analytics/platform-detail/analytics-platform-detail',
  () => ({
    default: ({ brandId }: { brandId: string }) => {
      openedIds.push(brandId);
      return <p>Opened {brandId}</p>;
    },
  }),
);
vi.mock(
  '@app/(protected)/[orgSlug]/[brandSlug]/tasks/[id]/task-detail-page',
  () => ({
    default: ({ issueId }: { issueId: string }) => {
      openedIds.push(issueId);
      return <p>Opened {issueId}</p>;
    },
  }),
);

describe('detail routes in the prerendered shell', () => {
  beforeEach(() => {
    openedIds.length = 0;
  });

  it.each([
    ['trend', DiscoveryTrendDetailRoute],
    ['brand analytics', AnalyticsBrandDetailRoute],
    ['organization brand analytics', OrgAnalyticsBrandDetailRoute],
    ['brand platform analytics', AnalyticsBrandPlatformDetailRoute],
    ['task', IssueDetailRoute],
  ])('opens no %s until its id is known', (_name, Route) => {
    navigation.params = {
      id: '%%drp:id:a1b2%%',
      platform: '%%drp:platform:a1b2%%',
    };
    const { rerender } = render(<Route />);

    expect(screen.getByText('Loading page')).toBeInTheDocument();
    expect(openedIds).toEqual([]);

    navigation.params = { id: 'record1', platform: 'instagram' };
    rerender(<Route />);

    expect(screen.getByText('Opened record1')).toBeInTheDocument();
    expect(openedIds).toEqual(['record1']);
  });
});
