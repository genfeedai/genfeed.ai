import type { ITrendVideo } from '@genfeedai/contracts/interfaces';
import '@testing-library/jest-dom/vitest';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import TrendVideoGallery from './trend-video-gallery';

vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
}));

vi.mock('@/components/analytics/trends/social-media-player', () => ({
  default: ({ platform, title }: { platform?: string; title: string }) => (
    <div data-platform={platform} data-testid="player">
      {title}
    </div>
  ),
}));

function video(id: string, thumbnailUrl?: string): ITrendVideo {
  return {
    creatorHandle: 'creator',
    id,
    platform: 'tiktok',
    thumbnailUrl,
    title: `Video ${id}`,
    videoUrl: `https://example.com/${id}`,
    viewCount: 1000,
  } as ITrendVideo;
}

describe('TrendVideoGallery', () => {
  it('lists only videos that have a thumbnail', () => {
    render(
      <TrendVideoGallery
        isLoading={false}
        onClearHashtag={vi.fn()}
        onVideoClick={vi.fn()}
        selectedHashtag=""
        videos={[video('a', 'https://cdn.example.com/a.jpg'), video('b')]}
      />,
    );

    expect(screen.getAllByTestId('player')).toHaveLength(1);
    expect(screen.getByTestId('player')).toHaveTextContent('Video a');
  });

  it('has no timeframe switch of its own; the page header owns the range', () => {
    const legacyTimeframeProps = {
      onTimeframeChange: vi.fn(),
      timeframe: '72h',
    } as object;
    render(
      <TrendVideoGallery
        {...legacyTimeframeProps}
        isLoading={false}
        onClearHashtag={vi.fn()}
        onVideoClick={vi.fn()}
        selectedHashtag=""
        videos={[video('a', 'https://cdn.example.com/a.jpg')]}
      />,
    );

    expect(screen.queryByRole('radiogroup')).not.toBeInTheDocument();
  });

  it('tells each player its platform so an expired cover can fall back to the platform mark', () => {
    render(
      <TrendVideoGallery
        isLoading={false}
        onClearHashtag={vi.fn()}
        onVideoClick={vi.fn()}
        selectedHashtag=""
        videos={[video('a', 'https://cdn.example.com/a.jpg')]}
      />,
    );

    expect(screen.getByTestId('player')).toHaveAttribute(
      'data-platform',
      'tiktok',
    );
  });

  it('shows the empty message when no video has a thumbnail', () => {
    render(
      <TrendVideoGallery
        isLoading={false}
        onClearHashtag={vi.fn()}
        onVideoClick={vi.fn()}
        selectedHashtag=""
        videos={[video('b')]}
      />,
    );

    expect(screen.queryByTestId('player')).not.toBeInTheDocument();
    expect(screen.getByText('noContent')).toBeInTheDocument();
  });
});
