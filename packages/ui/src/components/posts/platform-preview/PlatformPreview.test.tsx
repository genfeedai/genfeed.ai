import { CredentialPlatform, IngredientCategory } from '@genfeedai/contracts';
import {
  type ChannelCapability,
  getCaptionCeiling,
  getChannelCapability,
} from '@genfeedai/contracts/api-types/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '@testing-library/jest-dom/vitest';
import PlatformPreview, {
  buildMediaFromIngredients,
  countPreviewCharacters,
  getPlatformPreviewIcon,
  hasDedicatedPlatformPreviewRenderer,
} from '@ui/posts/platform-preview/PlatformPreview';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@ui/tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

type MockImageProps = ComponentProps<'img'> & {
  fill?: boolean;
  priority?: boolean;
  unoptimized?: boolean;
};

vi.mock('next/image', () => ({
  default: ({
    fill: _fill,
    priority: _priority,
    unoptimized: _unoptimized,
    ...props
  }: MockImageProps) => <img {...props} alt={props.alt ?? ''} />,
}));

function requireCapability(platform: CredentialPlatform): ChannelCapability {
  const capability = getChannelCapability(platform);
  if (!capability) {
    throw new Error(`Missing capability for ${platform}`);
  }

  return capability;
}

const NativeImage = window.Image;
beforeEach(() => {
  vi.stubGlobal(
    'Image',
    class extends NativeImage {
      constructor() {
        super();
        Object.defineProperty(this, 'complete', { value: true });
        Object.defineProperty(this, 'naturalWidth', { value: 100 });
      }
    },
  );
});
afterEach(() => vi.unstubAllGlobals());

describe('PlatformPreview', () => {
  it('keeps the TikTok frame at its full width instead of shrinking it to its caption', () => {
    render(
      <PlatformPreview
        target={{
          platform: CredentialPlatform.TIKTOK,
          caption: 'A saved TikTok post',
          media: [
            {
              id: 'slide',
              kind: 'image',
              url: '/vertical.png',
              alt: 'Vertical slide',
            },
          ],
        }}
      />,
    );
    // The preview card lays its children out as a flex column, where an
    // auto-margin child shrinks to its content. The frame holds only the
    // image (absolutely sized) and an overlay, so it collapsed to a sliver.
    const frame = screen.getByTestId('preview-media').parentElement;
    expect(frame).toHaveClass('mx-auto', 'w-full', 'max-w-72');
  });

  it('groups the X account and platform without repeating its identity', () => {
    render(
      <PlatformPreview
        target={{
          platform: CredentialPlatform.TWITTER,
          author: { name: 'Genfeed', handle: 'genfeedai' },
          caption: 'A saved starter post',
        }}
      />,
    );
    expect(screen.getByTestId('preview-account-header')).toHaveTextContent(
      'Genfeed',
    );
    expect(screen.getAllByText('Genfeed')).toHaveLength(1);
    expect(screen.getAllByText('@genfeedai')).toHaveLength(1);
  });

  it.each([CredentialPlatform.INSTAGRAM, CredentialPlatform.TWITTER])(
    'fits a single %s image to its actual dimensions without letterboxing',
    (platform) => {
      render(
        <PlatformPreview
          target={{
            platform,
            caption: 'A saved image',
            media: [
              {
                id: 'natural',
                kind: 'image',
                url: '/landscape.png',
                alt: 'Landscape',
              },
            ],
          }}
        />,
      );
      const image = screen.getByAltText('Landscape');
      Object.defineProperty(image, 'naturalWidth', { value: 1200 });
      Object.defineProperty(image, 'naturalHeight', { value: 800 });
      fireEvent.load(image);
      expect(screen.getByTestId('platform-preview-media-natural')).toHaveStyle({
        aspectRatio: '1.5',
      });
    },
  );

  it('sizes a single Instagram video from the file once its metadata loads', () => {
    const { container } = render(
      <PlatformPreview
        target={{
          platform: CredentialPlatform.INSTAGRAM,
          caption: 'A reel',
          media: [
            {
              id: 'reel',
              kind: 'video',
              url: 'https://cdn.example.com/reel.mp4',
            },
          ],
        }}
      />,
    );
    const tile = screen.getByTestId('platform-preview-media-reel');
    // Before the file is read the tile takes the platform's feed format.
    expect(tile).toHaveStyle({ aspectRatio: '0.8' });

    const video = container.querySelector('video');
    if (!video) {
      throw new Error('expected the reel to render a video element');
    }
    Object.defineProperty(video, 'videoWidth', { value: 1080 });
    Object.defineProperty(video, 'videoHeight', { value: 1920 });
    fireEvent.loadedMetadata(video);

    expect(tile).toHaveStyle({ aspectRatio: '0.5625' });
    expect(video).toHaveClass('object-contain');
    expect(video).not.toHaveClass('object-cover');
  });

  it.each([CredentialPlatform.INSTAGRAM, CredentialPlatform.TWITTER])(
    'follows the stored dimensions of a single %s video before it loads',
    (platform) => {
      render(
        <PlatformPreview
          target={{
            platform,
            caption: 'A vertical clip',
            media: [
              {
                height: 1920,
                id: 'stored',
                kind: 'short_video',
                url: 'https://cdn.example.com/clip.mp4',
                width: 1080,
              },
            ],
          }}
        />,
      );
      expect(screen.getByTestId('platform-preview-media-stored')).toHaveStyle({
        aspectRatio: '0.5625',
      });
    },
  );

  it('carries the stored pixel size of an ingredient onto its preview media', () => {
    expect(
      buildMediaFromIngredients([
        {
          category: IngredientCategory.VIDEO,
          id: 'ing-sized',
          ingredientUrl: 'https://cdn.example.com/sized.mp4',
          metadataHeight: 1920,
          metadataWidth: 1080,
        } as IIngredient,
      ]),
    ).toMatchObject([{ height: 1920, id: 'ing-sized', width: 1080 }]);
  });

  it('lays a multi-slide Instagram post out as one strip, slides in publishing order', () => {
    render(
      <PlatformPreview
        target={{
          platform: CredentialPlatform.INSTAGRAM,
          caption: 'Five slides',
          media: ['a', 'b', 'c', 'd', 'e'].map((slide) => ({
            id: slide,
            kind: 'image' as const,
            url: `/${slide}.png`,
            alt: `Slide ${slide}`,
          })),
        }}
      />,
    );

    const strip = screen.getByTestId('preview-media');
    expect(strip).toHaveAttribute('data-media-layout', 'carousel');
    expect(
      Array.from(
        within(screen.getByTestId('preview-carousel-track')).getAllByRole(
          'img',
        ),
      ).map((img) => img.getAttribute('alt')),
    ).toEqual(['Slide a', 'Slide b', 'Slide c', 'Slide d', 'Slide e']);
  });

  it('shows which slide a carousel is on and offers only the way forward from the first', () => {
    render(
      <PlatformPreview
        target={{
          platform: CredentialPlatform.INSTAGRAM,
          caption: 'Five slides',
          media: ['a', 'b', 'c', 'd', 'e'].map((slide) => ({
            id: slide,
            kind: 'image' as const,
            url: `/${slide}.png`,
            alt: `Slide ${slide}`,
          })),
        }}
      />,
    );

    expect(screen.getByTestId('preview-carousel-counter')).toHaveTextContent(
      'ui.platformPreview.carouselPosition',
    );
    expect(
      screen.getByRole('button', { name: 'ui.platformPreview.carouselNext' }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', {
        name: 'ui.platformPreview.carouselPrevious',
      }),
    ).not.toBeInTheDocument();
  });

  it('lists every slide of a carousel as a picture that opens that slide, and hides the strip scrollbar', () => {
    const scrollTo = vi.fn();
    Element.prototype.scrollTo = scrollTo;
    render(
      <PlatformPreview
        target={{
          platform: CredentialPlatform.INSTAGRAM,
          caption: 'Four slides',
          media: ['a', 'b', 'c', 'd'].map((slide) => ({
            id: slide,
            kind: 'image' as const,
            url: `/${slide}.png`,
          })),
        }}
      />,
    );

    const thumbnails = screen.getByTestId('preview-carousel-thumbnails');
    expect(within(thumbnails).getAllByRole('button')).toHaveLength(4);
    expect(screen.getByTestId('preview-carousel-track').className).toContain(
      '[scrollbar-width:none]!',
    );

    Object.defineProperty(
      screen.getByTestId('preview-carousel-track'),
      'clientWidth',
      {
        configurable: true,
        value: 300,
      },
    );
    fireEvent.click(within(thumbnails).getAllByRole('button')[2]);
    expect(scrollTo).toHaveBeenCalledWith({ behavior: 'auto', left: 600 });
  });

  it('leaves the thumbnail strip out of a compact hover preview', () => {
    render(
      <PlatformPreview
        presentation="compact"
        target={{
          platform: CredentialPlatform.INSTAGRAM,
          caption: 'Four slides',
          media: ['a', 'b', 'c', 'd'].map((slide) => ({
            id: slide,
            kind: 'image' as const,
            url: `/${slide}.png`,
          })),
        }}
      />,
    );

    expect(
      screen.queryByTestId('preview-carousel-thumbnails'),
    ).not.toBeInTheDocument();
  });

  it('keeps compact hover video previews idle until playback is requested', () => {
    const { container } = render(
      <PlatformPreview
        presentation="compact"
        target={{
          author: { name: 'Genfeed', handle: 'genfeedai' },
          caption: 'A compact video preview',
          platform: CredentialPlatform.TIKTOK,
          media: [
            {
              id: 'clip',
              kind: 'short_video',
              url: 'https://cdn.example.com/clip.mp4',
            },
          ],
        }}
      />,
    );
    expect(container.querySelector('video')).toBeNull();
    expect(screen.queryByTestId('preview-card')).not.toBeInTheDocument();
    expect(screen.getByText('A compact video preview')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Video 1' }));
    expect(container.querySelector('video')).toHaveAttribute(
      'src',
      'https://cdn.example.com/clip.mp4',
    );
    expect(screen.getByText('A compact video preview')).toBeVisible();
  });

  it('registers dedicated renderers for every social layout', () => {
    expect(
      hasDedicatedPlatformPreviewRenderer(CredentialPlatform.TWITTER),
    ).toBe(true);
    expect(
      hasDedicatedPlatformPreviewRenderer(CredentialPlatform.LINKEDIN),
    ).toBe(true);
    expect(
      hasDedicatedPlatformPreviewRenderer(CredentialPlatform.INSTAGRAM),
    ).toBe(true);
    expect(hasDedicatedPlatformPreviewRenderer(CredentialPlatform.TIKTOK)).toBe(
      true,
    );
    expect(
      hasDedicatedPlatformPreviewRenderer(CredentialPlatform.YOUTUBE),
    ).toBe(true);
    expect(hasDedicatedPlatformPreviewRenderer(CredentialPlatform.REDDIT)).toBe(
      true,
    );
  });

  it('counts an X caption past 280 characters without cutting or blocking it', () => {
    const capability = requireCapability(CredentialPlatform.TWITTER);
    const caption = 'x'.repeat(capability.caption.maxLength + 5);

    render(
      <PlatformPreview
        target={{
          author: { handle: 'genfeed', name: 'Genfeed' },
          capability,
          caption,
          platform: CredentialPlatform.TWITTER,
        }}
      />,
    );

    expect(
      screen.getByText(
        `${countPreviewCharacters(caption, CredentialPlatform.TWITTER)}`,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Truncated after/)).not.toBeInTheDocument();
    expect(screen.queryByText(/long posts/)).not.toBeInTheDocument();
  });

  it('counts a long link as 23 characters on X', () => {
    const capability = requireCapability(CredentialPlatform.TWITTER);
    const caption = `Read https://example.com/${'a'.repeat(400)}`;

    render(
      <PlatformPreview
        target={{
          author: { handle: 'genfeed', name: 'Genfeed' },
          capability,
          caption,
          platform: CredentialPlatform.TWITTER,
        }}
      />,
    );

    expect(screen.getByText('28')).toBeInTheDocument();
  });

  it('cuts an X caption by weighted length, so CJK stops at half the ceiling', () => {
    const capability = requireCapability(CredentialPlatform.TWITTER);
    const ceiling = getCaptionCeiling(capability.caption);
    const caption = '日'.repeat(ceiling / 2 + 1);

    render(
      <PlatformPreview
        target={{
          author: { handle: 'genfeed', name: 'Genfeed' },
          capability,
          caption,
          platform: CredentialPlatform.TWITTER,
        }}
      />,
    );

    expect(
      screen.getByText(`Truncated after ${ceiling} characters.`),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        `${capability.label} captions must be ${ceiling} characters or fewer.`,
      ),
    ).toBeInTheDocument();
  });

  it('cuts an X caption past the long-post ceiling and reports it', () => {
    const capability = requireCapability(CredentialPlatform.TWITTER);
    const ceiling = getCaptionCeiling(capability.caption);
    const caption = 'x'.repeat(ceiling + 5);

    render(
      <PlatformPreview
        target={{
          author: { handle: 'genfeed', name: 'Genfeed' },
          capability,
          caption,
          platform: CredentialPlatform.TWITTER,
        }}
      />,
    );

    expect(
      screen.getByText(`Truncated after ${ceiling} characters.`),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        `${capability.label} captions must be ${ceiling} characters or fewer.`,
      ),
    ).toBeInTheDocument();
  });

  it('never invents a handle for an author without one', () => {
    const capability = requireCapability(CredentialPlatform.TWITTER);

    render(
      <PlatformPreview
        target={{
          author: { name: 'Genfeed' },
          capability,
          caption: 'Brand fallback preview',
          platform: CredentialPlatform.TWITTER,
        }}
      />,
    );

    expect(screen.getByText('Genfeed')).toBeInTheDocument();
    expect(screen.queryByText('@youraccount')).not.toBeInTheDocument();
  });

  it('shows the page a link shares, and the bare domain until it is known', () => {
    const target = {
      author: { handle: 'genfeed', name: 'Genfeed' },
      caption: 'Read it here: https://example.com/post.',
      platform: CredentialPlatform.TWITTER,
    };
    const { rerender } = render(<PlatformPreview target={target} />);

    expect(screen.getByTestId('preview-link-card')).toHaveTextContent(
      /^example\.com$/,
    );

    rerender(
      <PlatformPreview
        target={{
          ...target,
          linkPreview: {
            description: 'What the page says',
            title: 'Page title',
            url: 'https://example.com/post',
          },
        }}
      />,
    );

    const card = within(screen.getByTestId('preview-link-card'));
    expect(card.getByText('Page title')).toBeInTheDocument();
    expect(card.getByText('What the page says')).toBeInTheDocument();
  });

  it('renders thread segments with per-post counters', () => {
    const capability = requireCapability(CredentialPlatform.TWITTER);

    render(
      <PlatformPreview
        target={{
          author: { handle: 'genfeed', name: 'Genfeed' },
          capability,
          caption: 'First segment\n\nSecond segment',
          platform: CredentialPlatform.TWITTER,
          threadSegments: [
            { caption: 'First segment #launch', id: 'segment-1' },
            { caption: 'Second segment @team', id: 'segment-2' },
          ],
        }}
      />,
    );

    expect(screen.getAllByTestId('preview-card')).toHaveLength(1);
    expect(screen.queryByText(/Post 1$/)).not.toBeInTheDocument();
    const reply = within(screen.getByTestId('preview-reply'));
    expect(reply.getByText(/Post 2$/)).toBeInTheDocument();
    expect(reply.getByText('@team')).toBeInTheDocument();
    expect(screen.getByText('#launch')).toBeInTheDocument();
    expect(screen.getByText('@team')).toBeInTheDocument();
  });

  it('holds each post of an X thread to 280', () => {
    render(
      <PlatformPreview
        target={{
          capability: requireCapability(CredentialPlatform.TWITTER),
          caption: 'First segment',
          platform: CredentialPlatform.TWITTER,
          threadSegments: [
            { caption: 'a'.repeat(281), id: 'segment-1' },
            { caption: 'b'.repeat(282), id: 'segment-2' },
          ],
        }}
      />,
    );

    expect(screen.getByText('281/280')).toBeInTheDocument();
    expect(screen.getByText('282/280')).toBeInTheDocument();
  });

  it('keeps hidden publishing warnings on dedicated Reddit previews', () => {
    const capability = requireCapability(CredentialPlatform.REDDIT);

    render(
      <PlatformPreview
        target={{
          capability,
          caption: 'Share this to the community',
          platform: CredentialPlatform.REDDIT,
        }}
      />,
    );

    expect(screen.getAllByText('Reddit').length).toBeGreaterThan(0);
    expect(
      screen.getByText('Reddit is hidden from scheduler publishing.'),
    ).toBeInTheDocument();
  });

  it('surfaces media count validation from the capability catalog', () => {
    const capability = requireCapability(CredentialPlatform.INSTAGRAM);
    const maxItems = capability.media.maxItems ?? 0;

    render(
      <PlatformPreview
        target={{
          capability,
          caption: 'Carousel launch',
          media: Array.from({ length: maxItems + 1 }, (_, index) => ({
            id: `media-${index}`,
            kind: 'image',
          })),
          platform: CredentialPlatform.INSTAGRAM,
        }}
      />,
    );

    expect(
      screen.getByText(
        `${capability.label} allows at most ${maxItems} media item(s).`,
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('+1 more not shown')).toBeInTheDocument();
  });

  it('shows every image of a LinkedIn post, up to its photo limit (#13296)', () => {
    const capability = requireCapability(CredentialPlatform.LINKEDIN);
    const renderImages = (count: number) =>
      render(
        <PlatformPreview
          target={{
            capability,
            caption: 'Carousel launch',
            media: Array.from({ length: count }, (_, index) => ({
              id: `media-${index}`,
              kind: 'image',
            })),
            platform: CredentialPlatform.LINKEDIN,
          }}
        />,
      );

    const { unmount } = renderImages(6);
    expect(screen.queryByText(/more not shown/)).not.toBeInTheDocument();
    unmount();

    renderImages((capability.media.images?.maxItems ?? 0) + 1);
    expect(screen.getByText('+1 more not shown')).toBeInTheDocument();
  });

  it('flags the affected media item with the platform animation consequence', () => {
    const capability = requireCapability(CredentialPlatform.INSTAGRAM);
    const consequence = capability.media.animated.consequence;

    render(
      <PlatformPreview
        target={{
          capability,
          caption: 'Looping teaser',
          media: [
            { id: 'still-1', kind: 'image' },
            { id: 'gif-1', isAnimated: true, kind: 'image' },
          ],
          platform: CredentialPlatform.INSTAGRAM,
        }}
      />,
    );

    expect(capability.media.animated.supported).toBe(false);
    expect(consequence).toBeDefined();

    // The consequence is attached to the offending tile, not just the summary.
    const flaggedTile = screen.getByTestId('platform-preview-media-gif-1');
    expect(flaggedTile).toHaveTextContent(consequence as string);
    expect(
      screen.getByTestId('platform-preview-media-still-1'),
    ).not.toHaveTextContent(consequence as string);
  });

  it('renders the valid-with-warnings state without blocking the target', () => {
    const capability = requireCapability(CredentialPlatform.INSTAGRAM);

    render(
      <PlatformPreview
        target={{
          capability,
          caption: 'Looping teaser',
          media: [{ id: 'gif-1', isAnimated: true, kind: 'image' }],
          platform: CredentialPlatform.INSTAGRAM,
          // Otherwise valid, so the badge can only come from the warning.
          settings: { placement: 'feed' },
        }}
      />,
    );

    expect(screen.getByText('Warnings')).toBeInTheDocument();
    expect(screen.queryByText('Blocked')).not.toBeInTheDocument();
  });

  it('shows no status badge when validation is off, even for an unresolved Instagram placement', () => {
    const capability = requireCapability(CredentialPlatform.INSTAGRAM);
    const target = {
      capability,
      caption: 'A reel',
      media: [
        {
          id: 'reel',
          kind: 'video' as const,
          url: 'https://cdn.example.com/reel.mp4',
        },
      ],
      platform: CredentialPlatform.INSTAGRAM,
    };

    const { rerender } = render(<PlatformPreview target={target} />);
    // With no placement the inferred check blocks the target.
    expect(screen.getByText('Blocked')).toBeInTheDocument();

    rerender(<PlatformPreview showValidation={false} target={target} />);
    expect(screen.queryByText('Blocked')).not.toBeInTheDocument();

    rerender(
      <PlatformPreview
        presentation="compact"
        showValidation={false}
        target={target}
      />,
    );
    expect(screen.queryByText('Blocked')).not.toBeInTheDocument();
  });

  it('splits a post into its media and everything else', () => {
    const target = {
      author: { handle: 'acme', name: 'Acme' },
      caption: 'First post',
      media: [
        {
          height: 1000,
          id: 'photo',
          kind: 'image' as const,
          url: 'https://cdn.example.com/photo.jpg',
          width: 800,
        },
      ],
      platform: CredentialPlatform.TWITTER,
      threadSegments: [
        { caption: 'First post', id: 'one' },
        { caption: 'The reply', id: 'two' },
      ],
    };
    const { unmount } = render(
      <PlatformPreview
        mediaMaxHeight="40rem"
        presentation="media"
        target={target}
      />,
    );
    expect(screen.getByTestId('platform-preview-media-photo')).toHaveStyle({
      aspectRatio: '0.8',
      maxWidth: '100%',
    });
    expect(screen.queryByText('First post')).toBeNull();
    unmount();

    render(<PlatformPreview presentation="text" target={target} />);
    expect(screen.queryByTestId('platform-preview-media-photo')).toBeNull();
    expect(screen.getByText('First post')).toBeVisible();
    expect(screen.getByText('The reply')).toBeVisible();
    expect(screen.getAllByText('Acme')[0]).toBeVisible();
  });

  it('shows a vertical video whole inside the media height cap', () => {
    const { container } = render(
      <PlatformPreview
        mediaMaxHeight="22rem"
        target={{
          platform: CredentialPlatform.INSTAGRAM,
          caption: 'A reel',
          media: [
            {
              id: 'reel',
              kind: 'video',
              url: 'https://cdn.example.com/reel.mp4',
            },
          ],
        }}
      />,
    );
    const video = container.querySelector('video');
    if (!video) {
      throw new Error('expected the reel to render a video element');
    }
    Object.defineProperty(video, 'videoWidth', { value: 1080 });
    Object.defineProperty(video, 'videoHeight', { value: 1920 });
    fireEvent.loadedMetadata(video);

    const tile = screen.getByTestId('platform-preview-media-reel');
    expect(tile).toHaveStyle({
      aspectRatio: '0.5625',
      maxHeight: '22rem',
      maxWidth: 'calc(22rem * 0.5625)',
      width: '100%',
    });
  });

  it('resolves platform aliases through the shared platform helpers', () => {
    expect(hasDedicatedPlatformPreviewRenderer('x')).toBe(true);

    render(
      <PlatformPreview
        target={{
          author: { handle: 'genfeed', name: 'Genfeed' },
          caption: 'Alias routed draft',
          platform: 'x',
        }}
      />,
    );

    expect(
      screen.getByRole('article', { name: 'X (Twitter) platform preview' }),
    ).toBeInTheDocument();
  });

  it('never falls back to another platform brand icon', () => {
    const twitterIcon = getPlatformPreviewIcon(CredentialPlatform.TWITTER);

    expect(getPlatformPreviewIcon(CredentialPlatform.REDDIT)).not.toBe(
      twitterIcon,
    );
    expect(getPlatformPreviewIcon('myspace')).not.toBe(twitterIcon);
    expect(getPlatformPreviewIcon('x')).toBe(twitterIcon);
  });

  it('maps ingredients onto preview media for composer surfaces', () => {
    const media = buildMediaFromIngredients([
      {
        category: IngredientCategory.VIDEO,
        id: 'ing-1',
        ingredientUrl: 'https://cdn.example.com/video.mp4',
        metadataDuration: 65,
        metadataLabel: 'Launch teaser',
        thumbnailUrl: 'https://cdn.example.com/thumb.jpg',
      } as IIngredient,
      {
        category: IngredientCategory.GIF,
        id: 'ing-2',
        ingredientUrl: 'https://cdn.example.com/loop.gif',
      } as IIngredient,
    ]);

    expect(media).toEqual([
      {
        alt: 'Launch teaser',
        durationLabel: '1:05',
        id: 'ing-1',
        isAnimated: false,
        kind: 'video',
        thumbnailUrl: 'https://cdn.example.com/thumb.jpg',
        url: 'https://cdn.example.com/video.mp4',
      },
      {
        alt: 'Media 2',
        durationLabel: undefined,
        id: 'ing-2',
        isAnimated: true,
        kind: 'image',
        thumbnailUrl: undefined,
        url: 'https://cdn.example.com/loop.gif',
      },
    ]);
    expect(buildMediaFromIngredients(undefined)).toEqual([]);
  });
});

describe('unified completed post previews', () => {
  it.each([
    CredentialPlatform.TWITTER,
    CredentialPlatform.THREADS,
    CredentialPlatform.INSTAGRAM,
    CredentialPlatform.LINKEDIN,
    CredentialPlatform.TIKTOK,
    CredentialPlatform.YOUTUBE,
    CredentialPlatform.REDDIT,
    CredentialPlatform.FACEBOOK,
    CredentialPlatform.PINTEREST,
  ])('renders the supplied author avatar on %s', (platform) => {
    const { container } = render(
      <PlatformPreview
        target={{
          platform,
          caption: 'Launch day',
          author: {
            name: 'Vincent',
            avatarUrl: 'https://example.com/vincent.jpg',
          },
        }}
      />,
    );
    expect(
      container.querySelector('img[src="https://example.com/vincent.jpg"]'),
    ).not.toBeNull();
  });
  it('renders Threads as a dedicated feed with every thread segment and first comment', () => {
    render(
      <PlatformPreview
        target={{
          platform: CredentialPlatform.THREADS,
          caption: 'Hook',
          threadSegments: [
            { id: '1', caption: 'Hook' },
            { id: '2', caption: 'The detail' },
          ],
          firstComment: 'A useful link',
        }}
      />,
    );
    expect(
      hasDedicatedPlatformPreviewRenderer(CredentialPlatform.THREADS),
    ).toBe(true);
    expect(screen.getByText('The detail')).toBeInTheDocument();
    expect(screen.getByTestId('preview-first-comment')).toHaveTextContent(
      'A useful link',
    );
  });
  it('plays video assets without treating the movie URL as an image', () => {
    render(
      <PlatformPreview
        target={{
          platform: CredentialPlatform.YOUTUBE,
          caption: 'Watch this',
          media: [
            {
              id: 'movie',
              kind: 'video',
              url: 'https://example.com/movie.mp4',
            },
          ],
        }}
      />,
    );
    expect(
      screen.getByRole('group', { name: 'Video controls' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Play video' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Video 1')).toHaveAttribute(
      'src',
      'https://example.com/movie.mp4',
    );
  });
});

it('keeps same-platform accounts separately selectable and preserves selection when targets reorder', () => {
  const first = {
    id: 'account-one',
    platform: 'twitter',
    caption: 'First account draft',
    author: { name: 'First', handle: 'first' },
  };
  const second = {
    id: 'account-two',
    platform: 'twitter',
    caption: 'Second account draft',
    author: { name: 'Second', handle: 'second' },
  };
  const { rerender } = render(
    <PlatformPreview targets={[first, second]} activePlatform="twitter" />,
  );
  fireEvent.click(screen.getByRole('radio', { name: /@second/ }));
  expect(screen.getByText('Second account draft')).toBeInTheDocument();
  expect(screen.queryByText('First account draft')).not.toBeInTheDocument();
  expect(screen.getByRole('radio', { name: /@second/ })).toHaveAttribute(
    'aria-checked',
    'true',
  );
  expect(screen.getByRole('radio', { name: /@first/ })).toHaveAttribute(
    'aria-checked',
    'false',
  );
  rerender(
    <PlatformPreview targets={[second, first]} activePlatform="twitter" />,
  );
  expect(screen.getByText('Second account draft')).toBeInTheDocument();
  rerender(<PlatformPreview targets={[first]} activePlatform="twitter" />);
  expect(screen.getByText('First account draft')).toBeInTheDocument();
});

it('shows the account with the platform logo in its corner and no platform header', () => {
  render(
    <PlatformPreview
      target={{
        author: { handle: 'itsshaylamonroe', name: 'Shayla Monroe' },
        caption: 'Snow day in the city',
        platform: CredentialPlatform.INSTAGRAM,
      }}
    />,
  );

  const header = screen.getByTestId('preview-account-header');
  expect(header).toHaveTextContent('Shayla Monroe');
  expect(header).toHaveTextContent('@itsshaylamonroe');
  expect(within(header).getAllByText('Instagram')).toHaveLength(1);
  expect(screen.queryByRole('heading')).not.toBeInTheDocument();
});

describe('PlatformPreview author', () => {
  it('shows the platform logo, not a made-up account, when no account is known', () => {
    render(
      <PlatformPreview
        target={{
          caption: 'Hello world',
          id: 'target-1',
          platform: CredentialPlatform.LINKEDIN,
        }}
      />,
    );

    expect(screen.queryByText('Your Account')).not.toBeInTheDocument();
    expect(screen.getAllByText('LinkedIn').length).toBeGreaterThan(0);
  });

  it('names the account when one is known', () => {
    render(
      <PlatformPreview
        target={{
          author: { handle: 'acme', name: 'Acme' },
          caption: 'Hello world',
          id: 'target-1',
          platform: CredentialPlatform.LINKEDIN,
        }}
      />,
    );

    expect(screen.getByText('Acme')).toBeInTheDocument();
  });
});

describe('a published post preview', () => {
  const ENGAGEMENT_ICONS =
    'svg.lucide-heart, svg.lucide-thumbs-up, svg.lucide-message-circle, svg.lucide-bookmark, svg.lucide-refresh-cw, svg.lucide-send';

  it.each([
    CredentialPlatform.TWITTER,
    CredentialPlatform.THREADS,
    CredentialPlatform.INSTAGRAM,
    CredentialPlatform.LINKEDIN,
    CredentialPlatform.FACEBOOK,
    CredentialPlatform.REDDIT,
  ])(
    'draws the %s engagement icons on a draft and not once published',
    (platform) => {
      const target = {
        author: { name: 'Genfeed' },
        caption: 'Launch day',
        platform,
      };
      const draft = render(<PlatformPreview target={target} />);
      expect(draft.container.querySelector(ENGAGEMENT_ICONS)).not.toBeNull();
      draft.unmount();

      const published = render(<PlatformPreview isPublished target={target} />);
      expect(published.container.querySelector(ENGAGEMENT_ICONS)).toBeNull();
    },
  );

  it('shows the X character counter on a draft and not once published', () => {
    const target = {
      author: { name: 'Genfeed' },
      caption: 'Launch day',
      platform: CredentialPlatform.TWITTER,
    };
    const draft = render(<PlatformPreview target={target} />);
    expect(screen.getByText('10')).toBeInTheDocument();
    draft.unmount();

    render(<PlatformPreview isPublished target={target} />);
    expect(screen.queryByText('10')).not.toBeInTheDocument();
    expect(screen.getByText('Launch day')).toBeInTheDocument();
  });

  it('asks for missing media on a draft and not once published', () => {
    const target = {
      author: { name: 'Genfeed' },
      caption: 'Launch day',
      platform: CredentialPlatform.INSTAGRAM,
    };
    const draft = render(<PlatformPreview target={target} />);
    expect(screen.getByText('Media required')).toBeInTheDocument();
    draft.unmount();

    render(<PlatformPreview isPublished target={target} />);
    expect(screen.queryByText('Media required')).not.toBeInTheDocument();
  });

  it('keeps the caption, media and account in a published TikTok preview but not its count', () => {
    const target = {
      author: { handle: 'genfeed', name: 'Genfeed' },
      caption: 'Launch day',
      platform: CredentialPlatform.TIKTOK,
    };
    const draft = render(<PlatformPreview target={target} />);
    expect(draft.container).toHaveTextContent(/\d+\/\d+/);
    draft.unmount();

    const published = render(<PlatformPreview isPublished target={target} />);
    expect(published.container).not.toHaveTextContent(/\d+\/\d+/);
    expect(published.container).toHaveTextContent('Launch day');
  });

  it('keeps the media grid inside a narrow card instead of widening its tiles', () => {
    render(
      <PlatformPreview
        target={{
          platform: CredentialPlatform.TWITTER,
          caption: 'Four pictures',
          media: ['a', 'b', 'c', 'd'].map((id) => ({
            id,
            kind: 'image' as const,
            url: `/${id}.png`,
            alt: `Picture ${id}`,
          })),
        }}
      />,
    );
    // With a fixed aspect ratio, a minimum height is a minimum width too.
    const tile = screen.getByAltText('Picture a').closest('.aspect-video');
    expect(tile?.className).not.toMatch(/\bmin-h-(?!0\b)/);
  });

  describe('a caption longer than its card', () => {
    const target = {
      caption: 'A very long caption',
      platform: CredentialPlatform.TWITTER,
    };
    function layOut(scrollHeight: number) {
      vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(
        scrollHeight,
      );
      vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(190);
    }
    afterEach(() => vi.restoreAllMocks());

    it('offers "Read more" where the caption can be opened', () => {
      layOut(900);
      const onReadMore = vi.fn();
      render(<PlatformPreview onReadMore={onReadMore} target={target} />);
      const button = screen.getByRole('button', { name: 'Read more' });
      fireEvent.click(button);
      expect(onReadMore).toHaveBeenCalledWith(button);
    });

    it.each([CredentialPlatform.INSTAGRAM, CredentialPlatform.TIKTOK])(
      'cuts the caption the same way on %s',
      (platform) => {
        layOut(900);
        const onReadMore = vi.fn();
        render(
          <PlatformPreview
            onReadMore={onReadMore}
            target={{ ...target, platform }}
          />,
        );
        const button = screen.getByRole('button', { name: 'Read more' });
        fireEvent.click(button);
        expect(onReadMore).toHaveBeenCalledWith(button);
      },
    );

    it('offers nothing when the caption fits', () => {
      layOut(190);
      render(<PlatformPreview onReadMore={vi.fn()} target={target} />);
      expect(
        screen.queryByRole('button', { name: 'Read more' }),
      ).not.toBeInTheDocument();
    });

    it('shows the caption whole where nothing can open it', () => {
      layOut(900);
      render(<PlatformPreview target={target} />);
      expect(screen.getByText('A very long caption')).not.toHaveClass(
        'line-clamp-8',
      );
      expect(
        screen.queryByRole('button', { name: 'Read more' }),
      ).not.toBeInTheDocument();
    });
  });
});
