import type { TrendItem } from '@props/trends/trends-page.props';
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import TrendingTopicsSection from './TrendingTopicsSection';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

vi.mock('@contexts/ui/context-sidebar-context', () => ({
  useContextSidebar: () => null,
  ContextSidebarPanel: ({
    children,
    selection,
  }: {
    children: ReactNode;
    selection: { kind: string; title: string } | null;
  }) =>
    selection ? (
      <aside data-kind={selection.kind} data-testid="context-sidebar">
        <h2>{selection.title}</h2>
        {children}
      </aside>
    ) : null,
}));

vi.mock('@/components/analytics/trends/social-media-player', () => ({
  default: ({ title }: { title: string }) => (
    <div data-testid="player">{title}</div>
  ),
}));

const trend = {
  createdAt: '2026-10-01T10:00:00.000Z',
  expiresAt: '2026-10-08T10:00:00.000Z',
  growthRate: 12,
  id: 'trend-1',
  isCurrent: true,
  mentions: 5400,
  metadata: { growthMeasured: true, sampleContent: 'Sample post body' },
  platform: 'tiktok',
  requiresAuth: false,
  topic: 'Cozy gaming',
  viralityScore: 72,
} as TrendItem;

function renderSection(
  props: {
    hasRowSidebar?: boolean;
    relevance?: 'brand' | 'market';
    trendingTopics?: TrendItem[];
  } = {},
) {
  return render(
    <TrendingTopicsSection
      getRowLink={(item) => ({
        href: `/acme/moonrise/discovery/trends/${item.id}`,
        label: `Open ${item.topic}`,
      })}
      hasRowSidebar={props.hasRowSidebar}
      isLoadingTrends={false}
      platformConfigLookup={{ tiktok: { label: 'TikTok' } }}
      relevance={props.relevance ?? 'brand'}
      trendingTopics={props.trendingTopics ?? [trend]}
    />,
  );
}

describe('TrendingTopicsSection', () => {
  it('puts the topic first and links it to the trend page', () => {
    renderSection();

    const link = screen.getByRole('link', { name: 'Open Cozy gaming' });
    expect(link).toHaveAttribute(
      'href',
      '/acme/moonrise/discovery/trends/trend-1',
    );
    expect(link.closest('td')).toBe(
      (link.closest('tr') as HTMLElement).querySelector('td'),
    );
  });

  it('opens the trend summary in the sidebar from the row, not the name link', () => {
    renderSection();

    const link = screen.getByRole('link', { name: 'Open Cozy gaming' });
    fireEvent.click(link);
    expect(screen.queryByTestId('context-sidebar')).not.toBeInTheDocument();

    fireEvent.click(within(link.closest('tr') as HTMLElement).getByText('72'));

    const sidebar = screen.getByTestId('context-sidebar');
    expect(sidebar).toHaveAttribute('data-kind', 'trend');
    expect(within(sidebar).getByText('Sample post body')).toBeVisible();
  });

  it('keeps only the page link where no sidebar can show the summary', () => {
    renderSection({ hasRowSidebar: false });

    const link = screen.getByRole('link', { name: 'Open Cozy gaming' });
    fireEvent.click(within(link.closest('tr') as HTMLElement).getByText('72'));

    expect(screen.queryByTestId('context-sidebar')).not.toBeInTheDocument();
    expect(link).toHaveAttribute(
      'href',
      '/acme/moonrise/discovery/trends/trend-1',
    );
  });

  it('keeps the column header in the flow so it cannot float over the rows mid-page', () => {
    renderSection({
      trendingTopics: Array.from({ length: 15 }, (_, index) => ({
        ...trend,
        id: `trend-${index}`,
        topic: `Topic ${index}`,
      })),
    });

    const head = screen
      .getByRole('columnheader', { name: /topic/i })
      .closest('thead');
    // Pinned to the page it carries the topbar offset; in the flow it has none.
    expect(head?.getAttribute('style')).toBeNull();
    expect(head).not.toHaveClass('z-20');
  });

  it('tells a brand with nothing matched where the match comes from, not to check collection', () => {
    renderSection({ relevance: 'brand', trendingTopics: [] });

    expect(screen.getByText('No trends match this brand yet.')).toBeVisible();
    expect(
      screen.getByText(/matched to the brand description and its keywords/i),
    ).toBeVisible();
    expect(screen.queryByText(/collection health/i)).not.toBeInTheDocument();
  });

  it('keeps the collection hint for an empty market view', () => {
    renderSection({ relevance: 'market', trendingTopics: [] });

    expect(screen.getByText('No trending topics available.')).toBeVisible();
    expect(screen.getByText(/check collection health/i)).toBeVisible();
  });

  it('lists an example post only when it has a thumbnail', () => {
    renderSection({
      trendingTopics: [
        {
          ...trend,
          sourcePreview: [
            {
              contentType: 'video',
              platform: 'tiktok',
              sourceUrl: 'https://example.com/with-thumbnail',
              text: 'Has a picture',
              thumbnailUrl: 'https://cdn.example.com/thumb.jpg',
              title: 'With thumbnail',
            },
            {
              contentType: 'video',
              mediaUrl: 'https://cdn.example.com/clip.mp4',
              platform: 'tiktok',
              sourceUrl: 'https://example.com/no-thumbnail',
              text: 'Has no picture',
              title: 'No thumbnail',
            },
            {
              contentType: 'video',
              platform: 'tiktok',
              sourceUrl: 'https://example.com/blank-thumbnail',
              text: 'Blank picture',
              thumbnailUrl: '   ',
              title: 'Blank thumbnail',
            },
          ],
        } as TrendItem,
      ],
    });

    expect(screen.getAllByTestId('player')).toHaveLength(1);
    expect(screen.getByTestId('player')).toHaveTextContent('With thumbnail');
    expect(screen.queryByText('Has no picture')).not.toBeInTheDocument();
    expect(screen.queryByText('Blank thumbnail')).not.toBeInTheDocument();
  });
});
