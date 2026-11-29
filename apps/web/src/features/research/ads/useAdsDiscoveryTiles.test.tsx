import type { CreateAdWatchedAdvertiserInput } from '@genfeedai/contracts/interfaces';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AdsDiscoveryTileModel } from './useAdsDiscovery';
import { useAdsDiscoveryTiles } from './useAdsDiscoveryTiles';
import '@testing-library/jest-dom/vitest';

const openRemix = vi.hoisted(() => vi.fn());
const videoPlayer = vi.hoisted(() => vi.fn());

vi.mock('@/features/research/remix/DiscoveryRemixProvider', () => ({
  useOptionalDiscoveryRemix: () => ({ openRemix, status: 'idle' }),
}));
vi.mock('@ui/display/video-player/VideoPlayer', () => ({
  default: (props: unknown) => {
    videoPlayer(props);
    return null;
  },
}));
vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useLocale: () => 'en', useTranslations: translateFromCatalog };
});
vi.mock('next/image', () => ({
  default: ({ src, alt }: { src: string; alt: string }) => (
    <img src={src} alt={alt} />
  ),
}));

function tile(
  sample: Partial<AdsDiscoveryTileModel['sample']> & { id: string },
  advertiser: Partial<AdsDiscoveryTileModel['advertiser']> = {},
): AdsDiscoveryTileModel {
  return {
    advertiser: {
      countries: [],
      creativeCount: 1,
      id: 'meta:123',
      name: 'Example',
      platforms: ['meta'],
      samples: [],
      ...advertiser,
    },
    key: `discovery-${sample.id}`,
    sample: { imageUrls: [], mediaUrls: [], videoUrls: [], ...sample },
  };
}

function Harness({
  brandId = 'brand',
  onWatch = vi.fn().mockResolvedValue(true),
  tiles,
}: {
  brandId?: string;
  onWatch?: (input: CreateAdWatchedAdvertiserInput) => Promise<boolean>;
  tiles: AdsDiscoveryTileModel[];
}): ReactNode {
  const wall = useAdsDiscoveryTiles({
    brandId,
    isWatching: false,
    onWatch,
    tiles,
  });
  return (
    <div>
      {wall.tiles}
      {wall.dialog}
    </div>
  );
}

describe('useAdsDiscoveryTiles', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows a saved creative as a media tile that remixes by performance id', () => {
    render(
      <Harness
        tiles={[
          tile({
            adPerformanceId: 'canonical-ad',
            freshness: 'saved',
            headline: 'Glow all day',
            id: 'a',
            imageUrls: ['https://example.com/a.jpg'],
          }),
        ]}
      />,
    );

    expect(screen.getByRole('img')).toHaveAttribute(
      'src',
      'https://example.com/a.jpg',
    );
    expect(screen.getByText('Glow all day')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remix' }));
    expect(openRemix).toHaveBeenCalledWith({
      adPerformanceId: 'canonical-ad',
      kind: 'public_ad',
    });
  });

  it('opens a video in a dialog on the saved video player', async () => {
    render(
      <Harness
        tiles={[
          tile({
            freshness: 'saved',
            id: 'v',
            imageUrls: ['https://example.com/v.jpg'],
            mediaType: 'video',
            videoUrls: [
              'https://example.com/creative-video?mime_type=video_mp4',
            ],
          }),
        ]}
      />,
    );

    expect(videoPlayer).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Example/ }));

    await waitFor(() =>
      expect(videoPlayer).toHaveBeenCalledWith(
        expect.objectContaining({
          ariaLabel: 'Public ad video preview',
          src: 'https://example.com/creative-video?mime_type=video_mp4',
          thumbnail: 'https://example.com/v.jpg',
        }),
      ),
    );
  });

  it('embeds a YouTube video and disables Remix without a canonical source', async () => {
    render(
      <Harness
        tiles={[
          tile({
            id: 'y',
            imageUrls: ['https://example.com/y.jpg'],
            videoUrls: ['https://youtu.be/dQw4w9WgXcQ'],
          }),
        ]}
      />,
    );

    expect(screen.getByRole('button', { name: 'Remix' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: /Example/ }));
    expect(await screen.findByTitle('Public ad video preview')).toHaveAttribute(
      'src',
      'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ',
    );
    expect(videoPlayer).not.toHaveBeenCalled();
  });

  it.each(['stale', 'unknown', undefined] as const)(
    'disables Remix for %s freshness and keeps the source link',
    (freshness) => {
      render(
        <Harness
          tiles={[
            tile({
              adPerformanceId: 'canonical',
              archiveUrl: 'https://example.com/archive',
              freshness,
              id: 'ad',
            }),
          ]}
        />,
      );

      expect(screen.getByRole('button', { name: 'Remix' })).toBeDisabled();
      expect(
        screen.getAllByText(
          freshness === 'stale'
            ? 'Stale source — Remix unavailable'
            : 'Source freshness unknown — Remix unavailable',
        ).length,
      ).toBeGreaterThan(0);
    },
  );

  it('disables Remix when no brand is selected', () => {
    render(
      <Harness
        brandId=""
        tiles={[
          tile({ adPerformanceId: 'canonical', freshness: 'saved', id: 'ad' }),
        ]}
      />,
    );

    expect(screen.getByRole('button', { name: 'Remix' })).toBeDisabled();
  });
});
