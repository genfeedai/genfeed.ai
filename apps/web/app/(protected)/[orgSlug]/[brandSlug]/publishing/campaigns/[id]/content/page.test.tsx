// @vitest-environment jsdom

import { PageScope } from '@genfeedai/contracts';
import { assertSourceHasExport } from '@shared/pages/sourceContractTestUtils';
import { render, screen } from '@testing-library/react';
import { type ComponentProps, Suspense } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type CampaignDetailShell from '@/features/campaigns/detail/CampaignDetailShell';
import PublishingCampaignContentView from './campaign-content-view';
import Page from './page';

assertSourceHasExport(
  'app/(protected)/[orgSlug]/[brandSlug]/publishing/campaigns/[id]/content/page.tsx',
);

const { renderPostsListPageMock } = vi.hoisted(() => ({
  renderPostsListPageMock: vi.fn(),
}));
vi.mock('../../../publishing-list-page', () => ({
  renderPostsListPage: (args: unknown) => {
    renderPostsListPageMock(args);
    return <div data-testid="posts-list" />;
  },
}));
vi.mock('@/features/campaigns/detail/CampaignDetailShell', () => ({
  default: ({
    campaignId,
    section,
    children,
  }: ComponentProps<typeof CampaignDetailShell>) => (
    <section
      data-testid="campaign-shell"
      data-id={campaignId}
      data-section={section}
    >
      {children}
    </section>
  ),
}));

describe('brand campaign content adapter', () => {
  it('wraps the async content view in a Suspense boundary without awaiting params at top level', () => {
    const element = Page({
      params: Promise.resolve({ id: 'cmp-brand-1' }),
      searchParams: Promise.resolve({}),
    });

    expect(element.type).toBe(Suspense);
  });

  it.each(['cmp-brand-2', 'cmp-brand-literal'])(
    'awaits %s and forwards the exact search promise and publishing scope',
    async (id) => {
      renderPostsListPageMock.mockClear();
      const params =
        Promise.withResolvers<Awaited<Parameters<typeof Page>[0]['params']>>();
      const searchParams = Promise.resolve({ page: '2', search: 'literal' });
      const pending = PublishingCampaignContentView({
        params: params.promise,
        searchParams,
      });
      await Promise.resolve();
      expect(renderPostsListPageMock).not.toHaveBeenCalled();
      params.resolve({ id });
      render(await pending);
      expect(renderPostsListPageMock).toHaveBeenCalledWith({
        campaignId: id,
        searchParams,
        scope: PageScope.PUBLISHING,
      });
      expect(renderPostsListPageMock.mock.calls[0][0].searchParams).toBe(
        searchParams,
      );
      expect(screen.getByTestId('campaign-shell')).toHaveAttribute(
        'data-id',
        id,
      );
      expect(screen.getByTestId('campaign-shell')).toHaveAttribute(
        'data-section',
        'content',
      );
      expect(screen.getByTestId('posts-list')).toBeInTheDocument();
    },
  );
});
