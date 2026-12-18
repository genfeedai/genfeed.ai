import { IngredientCategory } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { render, screen } from '@testing-library/react';
import { LightboxThumbnail } from '@ui/layouts/lightbox/LightboxMedia';
import { describe, expect, it, vi } from 'vitest';

const grants = vi.hoisted(() => ({
  current: null as null | {
    expiresAt: string | null;
    id: string;
    purpose: string;
    state: string;
    thumbnailUrl: string | null;
    url: string | null;
  },
}));

vi.mock('@genfeedai/hooks/media/use-authorized-media-preview', () => ({
  useAuthorizedMediaPreview: () => grants.current,
}));

const clip = {
  category: IngredientCategory.VIDEO,
  id: 'clip',
  ingredientUrl: '',
  metadataLabel: 'Clip',
  thumbnailUrl: 'https://assets.test/placeholders/portrait.jpg',
} as IIngredient;

describe('LightboxThumbnail', () => {
  it("shows a granted video's signed poster", () => {
    grants.current = {
      expiresAt: null,
      id: 'clip',
      purpose: 'preview',
      state: 'READY',
      thumbnailUrl: 'https://cdn.test/signed-poster.jpg',
      url: 'https://cdn.test/signed-video.mp4',
    };
    render(<LightboxThumbnail item={clip} isVideo />);
    expect(
      screen.getByRole('img', { name: 'Video thumbnail' }),
    ).toHaveAttribute('src', 'https://cdn.test/signed-poster.jpg');
  });

  it('renders a muted video frame when a granted video has no poster', () => {
    grants.current = {
      expiresAt: null,
      id: 'clip',
      purpose: 'preview',
      state: 'READY',
      thumbnailUrl: null,
      url: 'https://cdn.test/signed-video.mp4',
    };
    const { container } = render(<LightboxThumbnail item={clip} isVideo />);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    const video = container.querySelector('video');
    expect(video).not.toBeNull();
    expect(video).toHaveAttribute('src', 'https://cdn.test/signed-video.mp4');
    expect(video?.muted).toBe(true);
  });

  it('falls back to a plain tile when a granted video has neither poster nor url', () => {
    grants.current = {
      expiresAt: null,
      id: 'clip',
      purpose: 'preview',
      state: 'PENDING',
      thumbnailUrl: null,
      url: null,
    };
    const { container } = render(<LightboxThumbnail item={clip} isVideo />);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(container.querySelector('video')).toBeNull();
  });
});
