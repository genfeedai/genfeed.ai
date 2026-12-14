import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import DeskMediaPreview from '@/features/trends/desk/desk-media-preview';
import { resetRepairedCoversForTest } from '@/features/trends/hooks/use-trend-cover-repair/use-trend-cover-repair';
import type { DiscoveryDeskItem } from '@/features/trends/props/discovery-desk.props';
import '@testing-library/jest-dom/vitest';

vi.mock('@ui/display/video-player/VideoPlayer', () => ({
  default: ({ mediaProps }: { mediaProps: { onError: () => void } }) => (
    <video aria-label="Native preview" onError={mediaProps.onError}>
      <track kind="captions" />
    </video>
  ),
}));

const repairCover = vi.hoisted(() => vi.fn());

vi.mock('@hooks/auth/use-authed-service/use-authed-service', () => ({
  useAuthedService: () => async () => ({ repairCover }),
}));

const item = {
  contentType: 'video',
  platform: 'youtube',
  title: 'Preview',
  mediaUrl: 'https://cdn.example.com/expired.mp4',
  sourceUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
  raw: { kind: 'viral_video', video: { id: 'yt-1' } },
} as DiscoveryDeskItem;

describe('Discovery preview fallback', () => {
  beforeEach(() => {
    repairCover.mockReset();
    resetRepairedCoversForTest();
  });

  it('falls back from a failed direct media URL to its muted YouTube embed', async () => {
    const { rerender } = render(<DeskMediaPreview item={item} isActive />);
    fireEvent.error(await screen.findByLabelText('Native preview'));
    const embed = await screen.findByTitle('Preview');
    expect(embed).toHaveAttribute('src', expect.stringContaining('mute=1'));
    expect(screen.queryByLabelText('Native preview')).not.toBeInTheDocument();
    rerender(<DeskMediaPreview item={item} isActive={false} />);
    expect(screen.queryByTitle('Preview')).not.toBeInTheDocument();
  });
  it('keeps the working embed on subsequent hovers instead of retrying expired media', async () => {
    const { rerender } = render(<DeskMediaPreview item={item} isActive />);
    fireEvent.error(await screen.findByLabelText('Native preview'));
    expect(await screen.findByTitle('Preview')).toBeInTheDocument();
    rerender(<DeskMediaPreview item={item} isActive={false} />);
    expect(screen.queryByTitle('Preview')).not.toBeInTheDocument();
    rerender(<DeskMediaPreview item={item} isActive />);
    expect(await screen.findByTitle('Preview')).toBeInTheDocument();
    expect(screen.queryByLabelText('Native preview')).not.toBeInTheDocument();
  });
  it('never loads a TikTok frame for a card with no saved copy', () => {
    const tiktok = {
      ...item,
      mediaUrl: 'https://www.tiktok.com/@creator/video/6718335390845095173',
      platform: 'tiktok',
      sourceUrl: 'https://www.tiktok.com/@creator/video/6718335390845095173',
      thumbnailUrl: 'https://cdn.example.com/cover.jpg',
    } as DiscoveryDeskItem;
    const { container } = render(<DeskMediaPreview item={tiktok} isActive />);
    expect(container.querySelector('iframe')).toBeNull();
    expect(screen.queryByLabelText('Native preview')).not.toBeInTheDocument();
  });

  it('swaps an expired TikTok cover for the copy the server repairs', async () => {
    repairCover.mockResolvedValue('https://cdn.genfeed.test/tiktok/p1.jpg');
    const tiktok = {
      ...item,
      id: 'p1',
      kind: 'source_post',
      mediaUrl: undefined,
      platform: 'tiktok',
      raw: { kind: 'source_post', post: { id: 'p1' } },
      sourceUrl: 'https://www.tiktok.com/@creator/video/6718335390845095173',
      thumbnailUrl: 'https://p16-sign.tiktokcdn.com/expired.jpeg',
    } as unknown as DiscoveryDeskItem;
    const { container } = render(
      <DeskMediaPreview item={tiktok} isActive={false} />,
    );
    const image = container.querySelector('img');
    expect(image).toHaveAttribute(
      'src',
      'https://p16-sign.tiktokcdn.com/expired.jpeg',
    );
    if (image) fireEvent.error(image);

    await waitFor(() =>
      expect(container.querySelector('img')).toHaveAttribute(
        'src',
        'https://cdn.genfeed.test/tiktok/p1.jpg',
      ),
    );
    expect(repairCover).toHaveBeenCalledWith('p1', 'source_post');
  });

  it('keeps the platform icon for other platforms without asking the server', () => {
    const { container } = render(
      <DeskMediaPreview
        item={{ ...item, thumbnailUrl: 'https://cdn.example.com/dead.jpg' }}
        isActive={false}
      />,
    );
    const image = container.querySelector('img');
    if (image) fireEvent.error(image);
    expect(repairCover).not.toHaveBeenCalled();
  });
});
