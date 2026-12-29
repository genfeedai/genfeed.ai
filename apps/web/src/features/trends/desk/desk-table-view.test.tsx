import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import {
  AppRouterContext,
  type AppRouterInstance,
} from 'next/dist/shared/lib/app-router-context.shared-runtime';
import { describe, expect, it, vi } from 'vitest';
import DeskTableView from '@/features/trends/desk/desk-table-view';
import type { DiscoveryDeskItem } from '@/features/trends/props/discovery-desk.props';
import { toDeskItemFromTrend } from './desk-items';
import '@testing-library/jest-dom/vitest';

const brief = vi.hoisted(() => ({
  createResearchBriefRun: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
}));
vi.mock('@contexts/user/brand-context/brand-context', () => ({
  useBrandId: () => 'brand-1',
}));
vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    createResearchBriefRun: brief.createResearchBriefRun,
  }),
}));
vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ success: brief.success, error: brief.error }),
  },
}));
vi.mock('@/features/research/remix/DiscoveryRemixProvider', () => ({
  useOptionalDiscoveryRemix: () => null,
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

function video(id: string, url: string): DiscoveryDeskItem {
  return {
    contentType: 'video',
    engagement: 10,
    id,
    key: `viral_video:${id}`,
    kind: 'viral_video',
    matchedTrends: [],
    metrics: {},
    platform: 'youtube',
    raw: {
      kind: 'viral_video',
      video: {
        id,
        videoUrl: url,
        platform: 'youtube',
        creatorHandle: 'creator',
        engagementRate: 0,
        velocity: 0,
        viralScore: 10,
      },
    },
    remixSelector: null,
    source: 'trends',
    mediaUrl: url,
    title: id,
    velocity: 0,
    virality: 10,
  };
}

function trendFinding(): DiscoveryDeskItem {
  return {
    ...video('Rising sound', 'https://youtube.com/watch?v=dQw4w9WgXcQ'),
    key: 'trend:t-1',
    kind: 'trend',
    raw: {
      item: { trendId: 'trend-9' },
      kind: 'trend',
    },
    text: 'Full caption body',
    title: 'Rising sound',
  } as unknown as DiscoveryDeskItem;
}

describe('Discovery table previews', () => {
  it('keeps hover independent of expansion and supports collapse while hovered', async () => {
    render(
      <DeskTableView
        cursorKey={null}
        href={(path) => path}
        items={[
          video('First video', 'https://youtube.com/watch?v=dQw4w9WgXcQ'),
        ]}
        onCursor={vi.fn()}
        onToggleSelect={vi.fn()}
        selection={new Set()}
      />,
    );
    const title = screen.getByText('First video');
    const row = title.closest('tr') as HTMLElement;
    fireEvent.pointerEnter(title);
    await screen.findByTitle('First video');
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    fireEvent.click(row);
    // Expanding closes the hover card; the inline detail owns the preview.
    await waitFor(() =>
      expect(document.querySelectorAll('iframe')).toHaveLength(1),
    );
    fireEvent.click(row);
    fireEvent.pointerLeave(title);
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });

  it('previews one video without changing row expansion', async () => {
    render(
      <DeskTableView
        cursorKey={null}
        href={(path) => path}
        items={[
          video('First video', 'https://youtube.com/watch?v=dQw4w9WgXcQ'),
          video('Second video', 'https://youtube.com/watch?v=jNQXAC9IVRw'),
        ]}
        onCursor={vi.fn()}
        onToggleSelect={vi.fn()}
        selection={new Set()}
      />,
    );
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    fireEvent.pointerEnter(screen.getByText('First video'));
    await screen.findByTitle('First video');
    fireEvent.pointerEnter(screen.getByText('Second video'));
    await screen.findByTitle('Second video');
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(screen.queryByTitle('First video')).not.toBeInTheDocument();
    fireEvent.pointerLeave(screen.getByText('Second video'));
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });
});

describe('Discovery table row contract', () => {
  it('links a trend finding to its page and leaves other findings unlinked', () => {
    render(
      <DeskTableView
        cursorKey={null}
        href={(path) => `/acme/moonrise${path}`}
        items={[
          trendFinding(),
          video('First video', 'https://youtube.com/watch?v=dQw4w9WgXcQ'),
        ]}
        onCursor={vi.fn()}
        onToggleSelect={vi.fn()}
        selection={new Set()}
      />,
    );

    expect(screen.getByRole('link', { name: 'Rising sound' })).toHaveAttribute(
      'href',
      '/acme/moonrise/discovery/trends/trend-9',
    );
    expect(
      screen.queryByRole('link', { name: 'First video' }),
    ).not.toBeInTheDocument();
  });

  it('selects the finding into the sidebar on a row click when embedded', () => {
    const onCursor = vi.fn();
    const onSelectFinding = vi.fn();
    const finding = trendFinding();
    render(
      <DeskTableView
        cursorKey={null}
        href={(path) => path}
        items={[finding]}
        onCursor={onCursor}
        onSelectFinding={onSelectFinding}
        onToggleSelect={vi.fn()}
        selection={new Set()}
      />,
    );

    fireEvent.click(screen.getByRole('link', { name: 'Rising sound' }));
    expect(onSelectFinding).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByText('Full caption body').closest('tr') as HTMLElement,
    );
    expect(onCursor).toHaveBeenCalledWith('trend:t-1');
    expect(onSelectFinding).toHaveBeenCalledWith(finding);
    // The sidebar owns the detail, so nothing expands beneath the row.
    expect(screen.getAllByText('Full caption body')).toHaveLength(1);
  });

  it('expands the finding inline on a row click when there is no sidebar', () => {
    render(
      <DeskTableView
        cursorKey={null}
        href={(path) => path}
        items={[trendFinding()]}
        onCursor={vi.fn()}
        onToggleSelect={vi.fn()}
        selection={new Set()}
      />,
    );

    const row = screen
      .getByText('Full caption body')
      .closest('tr') as HTMLElement;
    fireEvent.click(row);
    expect(screen.getAllByText('Full caption body')).toHaveLength(2);
    fireEvent.click(row);
    expect(screen.getAllByText('Full caption body')).toHaveLength(1);
  });
});

describe('Discovery table remix navigation', () => {
  it('prepares the remix destination when the pointer reaches the control', () => {
    const router = { prefetch: vi.fn() };
    const finding = {
      ...video('Source post', 'https://youtube.com/watch?v=dQw4w9WgXcQ'),
      remixSelector: { kind: 'source_post', sourcePostId: 'post-7' },
    } as unknown as DiscoveryDeskItem;

    render(
      <AppRouterContext.Provider value={router as unknown as AppRouterInstance}>
        <DeskTableView
          cursorKey={null}
          href={(path) => `/acme/moonrise${path}`}
          items={[finding]}
          onCursor={vi.fn()}
          onToggleSelect={vi.fn()}
          selection={new Set()}
        />
      </AppRouterContext.Provider>,
    );
    fireEvent.pointerEnter(screen.getByRole('button', { name: 'Remix' }));

    expect(router.prefetch.mock.calls).toEqual([
      ['/acme/moonrise/playground?platform=youtube&sourcePostId=post-7'],
    ]);
  });
});

describe('Discovery table research briefs', () => {
  async function saveBrief() {
    const item = toDeskItemFromTrend({
      authorHandle: 'builderx',
      contentRank: 1,
      contentType: 'tweet',
      id: 'source-1',
      matchedTrends: ['#AIAgents'],
      metrics: { likes: 120 },
      platform: 'twitter',
      requiresAuth: false,
      sourcePreviewState: 'live',
      sourceReferenceId: 'source-ref-1',
      sourceUrl: 'https://x.com/builderx/status/1',
      text: 'AI agents are getting embedded directly into content workflows.',
      title: 'AI agents are getting embedded directly into workflows',
      trendId: 'trend-1',
      trendMentions: 20000,
      trendTopic: '#AIAgents',
      trendViralityScore: 90,
    });
    render(
      <DeskTableView
        cursorKey={null}
        href={(path) => path}
        items={[item]}
        onCursor={vi.fn()}
        onToggleSelect={vi.fn()}
        selection={new Set()}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'More actions' });
    fireEvent.pointerDown(trigger);
    fireEvent.click(trigger);
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Save brief' }),
    );
  }

  it('saves the selected trend with its evidence and source identity', async () => {
    brief.createResearchBriefRun.mockResolvedValueOnce({ _id: 'run-1' });
    await saveBrief();
    await waitFor(() =>
      expect(brief.success).toHaveBeenCalledWith('Brief saved to Content Runs'),
    );
    const [brandId, payload] = brief.createResearchBriefRun.mock.calls[0] ?? [];
    expect(brandId).toBe('brand-1');
    expect(payload).toMatchObject({
      angle: 'AI agents are getting embedded directly into workflows',
      evidence: [
        'AI agents are getting embedded directly into workflows',
        'AI agents are getting embedded directly into content workflows.',
        'Creator: @builderx',
        'Source: https://x.com/builderx/status/1',
      ],
      matchedTrends: ['#AIAgents'],
      metrics: { likes: 120 },
      platform: 'twitter',
      sourceContentId: 'source-1',
      sourceReferenceId: 'source-ref-1',
      sourceUrl: 'https://x.com/builderx/status/1',
      trendId: 'trend-1',
      trendTopic: '#AIAgents',
    });
    expect(brief.error).not.toHaveBeenCalled();
  });

  it('allows another save after the first attempt fails', async () => {
    brief.createResearchBriefRun.mockRejectedValueOnce(new Error('offline'));
    await saveBrief();
    await waitFor(() =>
      expect(brief.error).toHaveBeenCalledWith('Failed to save brief'),
    );
    const trigger = screen.getByRole('button', { name: 'More actions' });
    fireEvent.pointerDown(trigger);
    fireEvent.click(trigger);
    expect(
      await screen.findByRole('menuitem', { name: 'Save brief' }),
    ).not.toHaveAttribute('data-disabled');
  });
});
