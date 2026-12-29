import { AdsChannel, AdsPlatform } from '@genfeedai/contracts/interfaces';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  DeskLightTableViewProps,
  DiscoveryDeskItem,
} from '@/features/trends/props/discovery-desk.props';
import '@testing-library/jest-dom/vitest';
import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  isPseudo: false,
  navigate: vi.fn(),
  openRemix: vi.fn().mockResolvedValue(undefined),
}));

// jsdom cannot navigate: record activations and forward every prop so Radix
// can turn the anchor into a menu item.
vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    onClick,
    ...props
  }: AnchorHTMLAttributes<HTMLAnchorElement> & {
    children: ReactNode;
    href: string;
  }) => (
    <a
      {...props}
      href={href}
      onClick={(event: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(event);
        if (!event.defaultPrevented) {
          mocks.navigate(href);
        }
        event.preventDefault();
      }}
    >
      {children}
    </a>
  ),
}));

vi.mock('next-intl', async () => {
  const { DEFAULT_LOCALE, PSEUDO_LOCALE } = await import(
    '@genfeedai/contracts/constants'
  );
  const { createTranslateFromCatalog } = await import(
    '@ui/tests/next-intl.stub'
  );
  const { loadMessages } = await import('@app-tests/../i18n/messages');
  return {
    useTranslations: (namespace: string) =>
      createTranslateFromCatalog(
        loadMessages(mocks.isPseudo ? PSEUDO_LOCALE : DEFAULT_LOCALE),
      )(namespace),
  };
});

import { translateFromPseudoCatalog } from '@app-tests/next-intl.stub';

vi.mock('@/features/research/remix/DiscoveryRemixProvider', () => ({
  useOptionalDiscoveryRemix: () => ({ openRemix: mocks.openRemix }),
}));

vi.mock('@/components/analytics/trends/social-media-player', () => ({
  default: ({
    sourcePostId,
    trendReferenceId,
    trendVideoId,
    sourceUrl,
  }: {
    sourcePostId?: string | null;
    trendReferenceId?: string | null;
    trendVideoId?: string | null;
    sourceUrl?: string | null;
  }) => (
    <p>
      Player for{' '}
      {trendVideoId ?? trendReferenceId ?? sourcePostId ?? 'no trend video'} at{' '}
      {sourceUrl}
    </p>
  ),
}));

import DeskLightTableView from './desk-light-table-view';

function buildItem(
  overrides: Partial<DiscoveryDeskItem> = {},
): DiscoveryDeskItem {
  const key = overrides.key ?? 'trend:default';
  return {
    authorHandle: 'builderx',
    contentType: 'post',
    engagement: 100,
    id: key,
    key,
    kind: 'trend',
    matchedTrends: ['#AIAgents'],
    metrics: { likes: 100 },
    platform: 'twitter',
    raw: {
      item: {
        id: key,
        platform: 'twitter',
        text: 'AI agents keep shipping',
        title: 'AI agents keep shipping',
        trendTopic: '#AIAgents',
        trendViralityScore: 80,
      },
      kind: 'trend',
    },
    remixSelector: {
      kind: 'trend_reference',
      sourceReferenceId: `ref-${key}`,
      trendId: `trend-${key}`,
    },
    source: 'trends',
    sourceUrl: 'https://x.com/builderx/status/1',
    text: 'AI agents keep shipping',
    title: 'AI agents keep shipping',
    trendTopic: '#AIAgents',
    velocity: 10,
    virality: 80,
    ...overrides,
  } as DiscoveryDeskItem;
}

const ITEM = buildItem({ key: 'trend:one', title: 'First signal' });

function renderView(overrides: Partial<DeskLightTableViewProps> = {}) {
  const props: DeskLightTableViewProps = {
    cursorKey: null,
    href: (path) => path,
    items: [ITEM],
    onCursor: vi.fn(),
    onSelectFinding: vi.fn(),
    onToggleSelect: vi.fn(),
    selection: new Set<string>(),
    ...overrides,
  };
  render(<DeskLightTableView {...props} />);
  return props;
}

function getCard() {
  return screen.getByTestId(`desk-light-card-${ITEM.key}`);
}

// Radix opens the dropdown on pointerdown, which jsdom does not synthesize
// from a click — fire both, as the other overflow-menu specs do.
function openOverflow() {
  const trigger = within(getCard()).getByRole('button', {
    name: 'More actions',
  });
  fireEvent.pointerDown(trigger);
  fireEvent.click(trigger);
}

describe('DeskLightTableView', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isPseudo = false;
  });

  it('localizes the untitled fallback and selection label without changing selection behavior', () => {
    mocks.isPseudo = true;
    const translate = translateFromPseudoCatalog('pages.discoveryTrends.card');
    const item = buildItem({ title: '', text: '', trendTopic: '' });
    const props = renderView({ items: [item] });
    expect(screen.getByText(translate('untitled'))).toBeVisible();
    fireEvent.click(
      screen.getByRole('checkbox', {
        name: translate('select', { title: item.key }),
      }),
    );
    expect(props.onToggleSelect).toHaveBeenCalledWith(item.key);
    expect(screen.queryByText('Untitled')).toBeNull();
  });

  it('shows who posted with the shared account avatar, falling back to initials', () => {
    renderView({
      items: [
        buildItem({
          authorAvatarUrl: undefined,
          authorHandle: 'builderx',
          authorName: 'Builder X',
          key: 'trend:one',
        }),
      ],
    });

    expect(getCard()).toHaveTextContent('@builderx');
    expect(getCard()).toHaveTextContent('BX');
  });

  it('packs cards on the Library ordered masonry instead of a fixed grid', () => {
    renderView();

    const wrapper = screen.getByTestId('desk-light-table-grid');

    expect(
      wrapper.querySelector('[data-masonry-layout="ordered"]'),
    ).toContainElement(getCard());
  });

  it('shows a post without media as a text tile, not an empty media frame', () => {
    renderView({
      items: [
        buildItem({
          key: 'trend:text',
          text: 'Your AI studio. Your servers. Your rules.',
          title: undefined,
          velocity: 0,
        }),
      ],
    });

    const card = within(screen.getByTestId('desk-light-card-trend:text'));
    expect(
      card.getByText('Your AI studio. Your servers. Your rules.'),
    ).toBeVisible();
    expect(card.queryByRole('img')).toBeNull();
    expect(card.queryByText('0/h')).toBeNull();
  });

  it('names the platform properly when a post has no author', () => {
    renderView({
      items: [
        buildItem({
          authorHandle: undefined,
          key: 'trend:no-author',
          platform: 'tiktok',
        }),
      ],
    });

    const card = within(screen.getByTestId('desk-light-card-trend:no-author'));
    expect(card.getAllByText('TikTok')[0]).toBeVisible();
    expect(card.queryByText('tiktok')).toBeNull();
  });

  it('shows an image post as media with its caption', () => {
    renderView({
      items: [
        buildItem({
          contentType: 'image',
          key: 'trend:image',
          thumbnailUrl: 'https://cdn.example.com/board.jpg',
          title: 'Brand board',
        }),
      ],
    });

    const card = within(screen.getByTestId('desk-light-card-trend:image'));
    expect(card.getByRole('img', { name: 'Brand board' })).toHaveAttribute(
      'src',
      'https://cdn.example.com/board.jpg',
    );
    expect(card.getByText('Brand board')).toBeInTheDocument();
  });

  it('is only the thumbnail: every detail sits on the media, none below it', () => {
    renderView({
      items: [
        buildItem({
          contentType: 'image',
          key: 'trend:image',
          metrics: { likes: 4321 },
          thumbnailUrl: 'https://cdn.example.com/board.jpg',
          title: 'Brand board',
        }),
      ],
    });

    const tile = screen.getByTestId('desk-light-card-trend:image');
    const target = within(tile).getByRole('button', { name: /Brand board/ });
    expect(target).toHaveTextContent(/4\.3k likes/);
    for (const text of ['Brand board', '@builderx']) {
      for (const node of within(tile).getAllByText(text)) {
        expect(target).toContainElement(node);
      }
    }
    expect(within(tile).getAllByText(/likes/)).toHaveLength(1);
  });

  it.each([
    ['youtube', null],
    ['tiktok', null],
    ['instagram', 'Reel'],
    ['twitter', 'Video'],
  ])('labels a %s video with %s', (platform, label) => {
    renderView({
      items: [
        buildItem({
          contentType: 'video',
          key: 'trend:clip',
          platform,
          thumbnailUrl: 'https://cdn.example.com/clip.jpg',
          title: 'A clip',
        }),
      ],
    });

    const card = within(screen.getByTestId('desk-light-card-trend:clip'));
    for (const badge of ['Reel', 'Video']) {
      expect(card.queryAllByText(badge)).toHaveLength(badge === label ? 1 : 0);
    }
  });

  it('shows a multi-image post as a carousel with its controls beside the card button', () => {
    // Embla reads a media query on mount and jsdom has none.
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({
        addEventListener: vi.fn(),
        matches: false,
        removeEventListener: vi.fn(),
      })),
    );
    renderView({
      items: [
        buildItem({
          contentType: 'image',
          key: 'trend:slides',
          mediaUrls: [1, 2, 3].map((n) => `https://cdn.example.com/${n}.jpg`),
          thumbnailUrl: 'https://cdn.example.com/1.jpg',
          title: 'Three boards',
        }),
      ],
    });

    const tile = screen.getByTestId('desk-light-card-trend:slides');
    const carousel = within(tile).getByRole('region', {
      name: 'Images in Three boards',
    });
    expect(
      [...carousel.querySelectorAll('img')].map((img) =>
        img.getAttribute('src'),
      ),
    ).toEqual([1, 2, 3].map((n) => `https://cdn.example.com/${n}.jpg`));
    for (const name of ['Previous image', 'Next image']) {
      const arrow = within(carousel).getByRole('button', { name });
      expect(arrow.parentElement?.closest('button')).toBeNull();
    }
  });

  it('falls back to a text tile when an image post fails to load', () => {
    renderView({
      items: [
        buildItem({
          contentType: 'image',
          key: 'trend:broken',
          text: 'Broken preview copy',
          thumbnailUrl: 'https://cdn.example.com/missing.jpg',
          title: 'Broken preview',
        }),
      ],
    });

    const card = within(screen.getByTestId('desk-light-card-trend:broken'));
    fireEvent.error(card.getByRole('img', { name: 'Broken preview' }));

    expect(card.queryByRole('img')).toBeNull();
    expect(card.getByText('Broken preview copy')).toBeVisible();
  });

  it('renders each card on the shared Card surface, without glass or lift', () => {
    renderView();

    const card = getCard();
    expect(card).toHaveClass('rounded-card', 'shadow-border');
    expect(card.className).not.toMatch(/gen-glass/);
    expect(card.tagName).not.toBe('BUTTON');
  });

  it('shows Remix as the only visible action beside the selection checkbox', () => {
    renderView();

    const card = within(getCard());
    // The first button is the card's cursor target (its media and copy), not
    // an action; after it come exactly Remix and the overflow trigger.
    expect(
      card
        .getAllByRole('button')
        .map(
          (button) =>
            button.getAttribute('aria-label') ?? button.textContent?.trim(),
        ),
    ).toEqual([
      expect.stringContaining('First signal'),
      'Remix',
      'More actions',
    ]);
    expect(card.getByRole('checkbox', { name: 'Select First signal' })).toBe(
      card.getByRole('checkbox'),
    );
    expect(card.queryByRole('button', { name: 'Use as context' })).toBeNull();
    expect(card.queryByRole('button', { name: 'Open source' })).toBeNull();
  });

  it('keeps the overflow menu closed until its trigger is used', () => {
    renderView();

    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(screen.queryByText('Use as context')).not.toBeInTheDocument();
  });

  it('opens the real overflow menu from the keyboard with Use as context and an Open source link', async () => {
    const user = userEvent.setup();
    const props = renderView();

    const trigger = within(getCard()).getByRole('button', {
      name: 'More actions',
    });
    trigger.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menu');

    expect(
      screen
        .getAllByRole('menuitem')
        .map((menuItem) => menuItem.textContent?.trim()),
    ).toEqual(['Use as context', 'Open source']);

    const source = screen.getByRole('menuitem', { name: 'Open source' });
    expect(source.tagName).toBe('A');
    expect(source).toHaveAttribute('href', 'https://x.com/builderx/status/1');
    expect(source).toHaveAttribute('target', '_blank');
    expect(source).toHaveAttribute('rel', 'noopener noreferrer');

    await user.click(screen.getByRole('menuitem', { name: 'Use as context' }));
    expect(props.onSelectFinding).toHaveBeenCalledWith(ITEM);
    expect(props.onCursor).not.toHaveBeenCalled();
    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument(),
    );
    expect(trigger).toHaveFocus();
  });

  it('closes the overflow menu on Escape and returns focus to its trigger', async () => {
    const user = userEvent.setup();
    renderView();

    const trigger = within(getCard()).getByRole('button', {
      name: 'More actions',
    });
    trigger.focus();
    await user.keyboard('{Enter}');
    await screen.findByRole('menu');

    await user.keyboard('{Escape}');

    await waitFor(() =>
      expect(screen.queryByRole('menu')).not.toBeInTheDocument(),
    );
    expect(trigger).toHaveFocus();
  });

  it('omits Open source when the source URL is not a safe http(s) link', async () => {
    renderView({
      items: [{ ...ITEM, sourceUrl: 'javascript:alert(1)' }],
    });

    openOverflow();
    await screen.findByRole('menu');

    expect(
      screen.queryByRole('menuitem', { name: 'Open source' }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole('menuitem', { name: 'Use as context' }),
    ).toBeInTheDocument();
  });

  it('opens the Discovery remix from the primary action without moving the cursor', () => {
    const props = renderView();

    fireEvent.click(within(getCard()).getByRole('button', { name: 'Remix' }));

    expect(mocks.openRemix).toHaveBeenCalledWith(ITEM.remixSelector);
    expect(props.onCursor).not.toHaveBeenCalled();
  });

  it('keeps selection and cursor as separate targets', () => {
    const props = renderView();
    const card = within(getCard());

    fireEvent.click(card.getByRole('checkbox'));
    expect(props.onToggleSelect).toHaveBeenCalledWith(ITEM.key);
    expect(props.onCursor).not.toHaveBeenCalled();

    fireEvent.click(card.getByText('First signal'));
    expect(props.onCursor).toHaveBeenCalledWith(ITEM.key);
  });

  it('hides the overflow menu when there is nothing to put in it', () => {
    renderView({
      items: [{ ...ITEM, sourceUrl: undefined }],
      onSelectFinding: undefined,
    });

    expect(
      within(getCard()).queryByRole('button', { name: 'More actions' }),
    ).toBeNull();
    expect(
      within(getCard()).getByRole('button', { name: 'Remix' }),
    ).toBeVisible();
  });

  it('loads only the hovered video, muted, and stops it on pointer leave', async () => {
    const videos = [
      {
        ...ITEM,
        key: 'video:first',
        id: 'first',
        contentType: 'video' as const,
        title: 'First video',
        mediaUrl: 'https://youtube.com/watch?v=dQw4w9WgXcQ',
        thumbnailUrl: 'https://cdn.example.com/poster.jpg',
      },
      {
        ...ITEM,
        key: 'video:second',
        id: 'second',
        contentType: 'video' as const,
        title: 'Second video',
        mediaUrl: 'https://youtube.com/watch?v=9bZkp7q19f0',
        thumbnailUrl: 'https://cdn.example.com/poster-2.jpg',
      },
    ];
    renderView({ items: videos });
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
    const first = screen.getByRole('button', { name: /First video/ });
    const second = screen.getByRole('button', { name: /Second video/ });
    fireEvent.pointerEnter(first);
    const youtube = await screen.findByTitle('First video');
    expect(youtube).toHaveAttribute('src', expect.stringContaining('mute=1'));
    fireEvent.pointerEnter(second);
    await screen.findByTitle('Second video');
    expect(document.querySelectorAll('iframe')).toHaveLength(1);
    expect(screen.queryByTitle('First video')).not.toBeInTheDocument();
    fireEvent.pointerLeave(second);
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });

  it('opens a video card in the Genfeed player instead of a platform embed', () => {
    const video = {
      ...ITEM,
      contentType: 'video' as const,
      id: 'video-1',
      key: 'viral_video:video-1',
      kind: 'viral_video' as const,
      sourceUrl: 'https://www.tiktok.com/@creator/video/1',
      thumbnailUrl: 'https://cdn.example.com/cover.jpg',
      title: 'Dance clip',
    };
    renderView({ items: [video] });

    fireEvent.click(screen.getByRole('button', { name: /Dance clip/ }));

    expect(
      screen.getByText(
        'Player for video-1 at https://www.tiktok.com/@creator/video/1',
      ),
    ).toBeInTheDocument();
    expect(document.querySelectorAll('iframe')).toHaveLength(0);
  });

  it('opens a Discovery trend video by its source reference, which carries no trend video id', () => {
    const base = buildItem({ key: 'trend:tiktok-1' });
    if (base.raw.kind !== 'trend') throw new Error('expected a trend item');
    const video: DiscoveryDeskItem = {
      ...base,
      contentType: 'video',
      platform: 'tiktok',
      raw: {
        ...base.raw,
        item: { ...base.raw.item, sourceReferenceId: 'reference-9' },
      },
      sourceUrl: 'https://www.tiktok.com/@creator/video/9',
      thumbnailUrl: 'https://cdn.example.com/cover.jpg',
      title: 'Trend clip',
    };
    renderView({ items: [video] });

    fireEvent.click(screen.getByRole('button', { name: /Trend clip/ }));

    expect(
      screen.getByText(
        'Player for reference-9 at https://www.tiktok.com/@creator/video/9',
      ),
    ).toBeInTheDocument();
  });

  it("opens a followed creator's video by the post id", () => {
    const base = buildItem({ key: 'source_post:post-4' });
    const video: DiscoveryDeskItem = {
      ...base,
      contentType: 'video',
      id: 'post-4',
      kind: 'source_post',
      platform: 'tiktok',
      sourceUrl: 'https://www.tiktok.com/@creator/video/4',
      thumbnailUrl: 'https://cdn.example.com/cover.jpg',
      title: 'Followed clip',
    };
    renderView({ items: [video] });

    fireEvent.click(screen.getByRole('button', { name: /Followed clip/ }));

    expect(
      screen.getByText(
        'Player for post-4 at https://www.tiktok.com/@creator/video/4',
      ),
    ).toBeInTheDocument();
  });

  it('keeps Remix visible but disabled when the item cannot be remixed', () => {
    renderView({ items: [{ ...ITEM, remixSelector: null }] });

    expect(
      within(getCard()).getByRole('button', { name: 'Remix' }),
    ).toBeDisabled();
  });

  it('renders a paid competitor ad with AdsMediaTile, opens detail on click, and disables remix for disclosure-only X ads', () => {
    const metaAd = {
      accountName: 'Acme Running',
      body: 'Zero-drop trainers.',
      channel: AdsChannel.ALL,
      explanation: 'Meta Ad Library creative.',
      id: 'ad-1',
      imageUrls: ['https://cdn.example.com/ad.jpg'],
      longevity: { daysLive: 18, isStillRunning: true, score: 65 },
      metrics: {},
      observedAt: '2026-12-10T00:00:00.000Z',
      platform: AdsPlatform.META as const,
      previewUrl: 'https://cdn.example.com/ad.jpg',
      source: 'public' as const,
      sourceId: 'meta-1',
      sourceLabel: 'Meta Ad Library',
      title: 'Run lighter',
      usagePolicy: 'remix_allowed' as const,
      versionCount: 3,
      videoUrls: [],
    };
    const xAd = {
      ...metaAd,
      id: 'ad-2',
      longevity: undefined,
      observedAt: undefined,
      platform: AdsPlatform.X as const,
      previewUrl: undefined,
      imageUrls: [],
      sourceId: 'x-1',
      sourceLabel: 'X Ads Repository disclosure',
      title: 'X disclosure ad',
      usagePolicy: 'disclosure_only' as const,
      versionCount: undefined,
    };
    const onSelectAd = vi.fn();
    renderView({
      items: [
        buildItem({
          authorName: 'Acme Running',
          contentType: 'image',
          daysRunning: 18,
          id: 'ad-1',
          isProven: true,
          key: 'ad:public:ad-1',
          kind: 'ad',
          observedAt: '2026-12-10T00:00:00.000Z',
          platform: 'meta',
          raw: { ad: metaAd, kind: 'ad' },
          remixSelector: { adPerformanceId: 'ad-1', kind: 'public_ad' },
          source: 'ads',
          thumbnailUrl: 'https://cdn.example.com/ad.jpg',
          title: 'Run lighter',
          versionCount: 3,
        }),
        buildItem({
          authorName: 'Acme Running',
          contentType: 'post',
          id: 'ad-2',
          isProven: false,
          key: 'ad:public:ad-2',
          kind: 'ad',
          platform: 'x',
          raw: { ad: xAd, kind: 'ad' },
          remixSelector: null,
          source: 'ads',
          title: 'X disclosure ad',
        }),
      ],
      onSelectAd,
    });

    const metaTile = within(
      screen.getByTestId('desk-light-card-ad:public:ad-1'),
    );
    expect(metaTile.getAllByText(/Paid/).length).toBeGreaterThan(0);
    expect(metaTile.getAllByText(/Proven/).length).toBeGreaterThan(0);
    expect(metaTile.getAllByText(/18d live/).length).toBeGreaterThan(0);
    expect(metaTile.getAllByText(/3 versions/).length).toBeGreaterThan(0);
    expect(metaTile.getAllByText(/Read/).length).toBeGreaterThan(0);
    fireEvent.click(
      metaTile.getByRole('button', { name: 'Inspect Run lighter' }),
    );
    expect(onSelectAd).toHaveBeenCalledWith(metaAd);
    fireEvent.click(metaTile.getByRole('button', { name: 'Remix' }));
    expect(mocks.openRemix).toHaveBeenCalledWith({
      adPerformanceId: 'ad-1',
      kind: 'public_ad',
    });

    const xTile = within(screen.getByTestId('desk-light-card-ad:public:ad-2'));
    expect(xTile.getByRole('button', { name: 'Remix' })).toBeDisabled();
  });
});
