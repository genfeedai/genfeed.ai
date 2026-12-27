import '@testing-library/jest-dom/vitest';
import { selectFilterOption } from '@app-tests/filter-menu.helpers';
import { Platform, Timeframe } from '@genfeedai/contracts';
import type { INewsItem, INewsRadar } from '@genfeedai/contracts/interfaces';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DiscoveryNews from './discovery-news';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

const mocks = vi.hoisted(() => ({
  brandSlug: 'moonrise',
  draft: vi.fn(),
  error: vi.fn(),
  getRadar: vi.fn(),
  isReady: true,
  success: vi.fn(),
}));

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({
    brandSlug: mocks.brandSlug,
    href: (path: string) => `/acme/${mocks.brandSlug || '~'}${path}`,
  }),
}));

vi.mock('@hooks/navigation/use-collection-scope/use-collection-scope', () => ({
  isBrandResourceReady: () => mocks.isReady,
  useCollectionScope: () => ({
    brandId: 'brand-1',
    isReady: true,
    organizationId: 'org-1',
    pageScope: 'brand',
  }),
}));

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({
    draft: mocks.draft,
    getRadar: mocks.getRadar,
  }),
}));

vi.mock('@services/core/notifications.service', () => ({
  NotificationsService: {
    getInstance: () => ({ error: mocks.error, success: mocks.success }),
  },
}));

const STORY: INewsItem = {
  id: 'story-1',
  matchedTerms: ['espresso'],
  origin: 'rss',
  publishedAt: new Date().toISOString(),
  sourceName: 'Coffee Weekly',
  summary: 'Prices moved again.',
  title: 'Espresso machines get cheaper',
  url: 'https://news.test/espresso',
};

function radar(overrides: Partial<INewsRadar> = {}): INewsRadar {
  return {
    items: [STORY],
    summary: { feedCount: 1, nicheTerms: ['espresso'], totalItems: 4 },
    ...overrides,
  };
}

function renderNews() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <DiscoveryNews />
    </QueryClientProvider>,
  );
}

describe('DiscoveryNews', () => {
  beforeEach(() => {
    Element.prototype.scrollIntoView = vi.fn();
    vi.clearAllMocks();
    mocks.brandSlug = 'moonrise';
    mocks.isReady = true;
    mocks.getRadar.mockResolvedValue(radar());
  });

  it('lists the ranked stories and links each to its source', async () => {
    renderNews();

    expect(
      await screen.findByRole('link', { name: STORY.title }),
    ).toHaveAttribute('href', STORY.url);
    expect(
      screen.getByText('1 of 4 stories, ranked on espresso'),
    ).toBeInTheDocument();
    expect(screen.getByText(/Coffee Weekly/)).toBeInTheDocument();
    expect(mocks.getRadar).toHaveBeenCalledWith(
      { brandId: 'brand-1', timeframe: Timeframe.H72 },
      expect.any(AbortSignal),
    );
    expect(mocks.draft).not.toHaveBeenCalled();
  });

  it('renders the publisher thumbnail in the shared masonry grid and drops a broken image', async () => {
    const imageUrl = 'https://news.test/beans.jpg';
    mocks.getRadar.mockResolvedValue(
      radar({ items: [{ ...STORY, imageUrl }] }),
    );
    renderNews();
    const link = await screen.findByRole('link', { name: STORY.title });
    expect(link.closest('[data-masonry-layout="ordered"]')).toBeInTheDocument();
    const image = within(link).getByRole('presentation');
    expect(image).toHaveAttribute('src', imageUrl);
    fireEvent.error(image);
    expect(image).not.toBeInTheDocument();
    expect(link).toHaveAttribute('href', STORY.url);
    expect(screen.getByRole('button', { name: 'Draft post' })).toBeEnabled();
  });

  it('leaves unsafe image URLs out of a readable story', async () => {
    mocks.getRadar.mockResolvedValue(
      radar({ items: [{ ...STORY, imageUrl: 'javascript:alert(1)' }] }),
    );
    renderNews();
    const story = await screen.findByRole('article');
    expect(story.querySelector('img')).toBeNull();
    expect(story).toHaveTextContent(STORY.title);
  });

  it('shows an unsafe story link as plain text', async () => {
    mocks.getRadar.mockResolvedValue(
      radar({ items: [{ ...STORY, url: 'javascript:alert(1)' }] }),
    );
    renderNews();

    expect(await screen.findByText(STORY.title)).toBeInTheDocument();
    expect(
      screen.queryByRole('link', { name: STORY.title }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ['post', 'Draft post', 'Review post', Platform.TWITTER],
    ['article', 'Draft article', 'Review article', undefined],
    ['image', 'Generate image', 'Review image', Platform.TWITTER],
  ])(
    'turns a click on %s into a draft in Approvals',
    async (kind, action, review, platform) => {
      mocks.draft.mockResolvedValue({
        kind,
        postId: 'post-1',
        turboRunId: 'run-1',
      });
      renderNews();

      fireEvent.click(await screen.findByRole('button', { name: action }));

      expect(await screen.findByRole('link', { name: review })).toHaveAttribute(
        'href',
        '/acme/moonrise/publishing/approvals/run-1',
      );
      expect(mocks.draft).toHaveBeenCalledExactlyOnceWith(kind, {
        brandId: 'brand-1',
        platform,
        requestKey: expect.any(String),
        sourceName: STORY.sourceName,
        summary: STORY.summary,
        title: STORY.title,
        url: STORY.url,
      });
      expect(mocks.success).toHaveBeenCalledOnce();
    },
  );

  it('drafts for the network picked in the filters', async () => {
    mocks.draft.mockResolvedValue({
      kind: 'post',
      postId: 'post-1',
      turboRunId: 'run-1',
    });
    renderNews();
    await screen.findByText(STORY.title);

    await selectFilterOption(userEvent.setup(), 'Draft for', 'LinkedIn');
    fireEvent.click(screen.getByRole('button', { name: 'Draft post' }));

    await waitFor(() =>
      expect(mocks.draft).toHaveBeenCalledWith(
        'post',
        expect.objectContaining({ platform: Platform.LINKEDIN }),
      ),
    );
  });

  it('retries a failed draft with the key of the first click', async () => {
    mocks.draft.mockRejectedValueOnce(new Error('gateway'));
    renderNews();

    fireEvent.click(
      await screen.findByRole('button', { name: 'Generate image' }),
    );
    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce());

    mocks.draft.mockResolvedValue({
      kind: 'image',
      postId: 'post-1',
      turboRunId: 'run-1',
    });
    fireEvent.click(screen.getByRole('button', { name: 'Generate image' }));
    await screen.findByRole('link', { name: 'Review image' });

    const keys = mocks.draft.mock.calls.map(
      ([, request]) => request.requestKey,
    );
    expect(keys).toHaveLength(2);
    expect(keys[1]).toBe(keys[0]);
  });

  it('reloads the stories for another window', async () => {
    renderNews();
    await screen.findByText(STORY.title);

    await selectFilterOption(userEvent.setup(), 'Published within', '7 days');

    await waitFor(() =>
      expect(mocks.getRadar).toHaveBeenLastCalledWith(
        { brandId: 'brand-1', timeframe: Timeframe.D7 },
        expect.any(AbortSignal),
      ),
    );
  });

  it('opens the feeds of the brand while stories are listed', async () => {
    renderNews();
    await screen.findByText(STORY.title);

    expect(
      screen.getByRole('link', { name: 'Manage RSS feeds' }),
    ).toHaveAttribute('href', '/acme/moonrise/discovery/news/feeds');
  });

  it('offers no feeds to manage outside a brand', async () => {
    mocks.brandSlug = '';
    renderNews();
    await screen.findByText(STORY.title);

    expect(screen.queryByRole('link', { name: 'Manage RSS feeds' })).toBeNull();
  });

  it('says the brand has no niche and keeps its feeds one click away', async () => {
    mocks.getRadar.mockResolvedValue(
      radar({
        items: [],
        summary: { feedCount: 0, nicheTerms: [], totalItems: 0 },
      }),
    );
    renderNews();

    expect(
      await screen.findByText(/This brand has no niche set/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('link', { name: 'Manage RSS feeds' }),
    ).toHaveAttribute('href', '/acme/moonrise/discovery/news/feeds');
  });

  it('reports a failed read instead of an empty window', async () => {
    mocks.getRadar.mockRejectedValue(new Error('down'));
    renderNews();

    expect(
      within(await screen.findByRole('alert')).getByText(
        /The news could not be loaded/,
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('No stories in this window'),
    ).not.toBeInTheDocument();
  });
});
