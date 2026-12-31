// @vitest-environment jsdom
import { IngredientCategory } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@genfeedai/services/core/environment.service';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import IngredientThumbnail from './IngredientThumbnail';

const mocks = vi.hoisted(() => ({
  grant: null as { thumbnailUrl?: string | null; url: string | null } | null,
}));

vi.mock('next/image', () => ({
  default: ({
    alt,
    fill,
    onError,
    src,
  }: {
    alt: string;
    fill?: boolean;
    onError?: () => void;
    src: string;
  }) => (
    <span data-fill={fill ? 'true' : undefined} data-src={src}>
      {alt}
      <img alt="" onError={onError} src={src} />
    </span>
  ),
}));

vi.mock('@genfeedai/hooks/media/use-authorized-media-preview', () => ({
  useAuthorizedMediaPreview: () => mocks.grant,
}));

const ingredient = {
  id: 'img-1',
  ingredientUrl: 'https://cdn.test/images/img-1.jpg',
} as IIngredient;

const videoIngredient = {
  category: IngredientCategory.VIDEO,
  id: 'vid-1',
} as IIngredient;

describe('IngredientThumbnail', () => {
  beforeEach(() => {
    mocks.grant = null;
  });

  it('shows a page for a PDF, not a broken picture', () => {
    mocks.grant = { url: 'https://cdn.test/documents/book' };
    const { container } = render(
      <IngredientThumbnail
        alt="Our story"
        ingredient={
          { category: IngredientCategory.DOCUMENT, id: 'book' } as IIngredient
        }
      />,
    );

    expect(screen.getByRole('img', { name: 'Our story' })).toBeVisible();
    expect(container.querySelector('.lucide-file-text')).not.toBeNull();
    expect(container.querySelector('[data-src]')).toBeNull();
  });

  it('shows the ingredient URL when no media grant is issued', () => {
    render(
      <IngredientThumbnail alt="Anna" ingredient={ingredient} size={40} />,
    );

    expect(screen.getByText('Anna')).toHaveAttribute(
      'data-src',
      'https://cdn.test/images/img-1.jpg',
    );
  });

  it('shows the placeholder when the image fails to load', () => {
    render(
      <IngredientThumbnail alt="Anna" ingredient={ingredient} size={40} />,
    );

    fireEvent.error(screen.getByText('Anna').querySelector('img') as Element);

    expect(screen.getByRole('img', { name: 'Anna' })).toBeVisible();
    expect(screen.queryByText('Anna')).toBeNull();
  });

  it('prefers the issued media grant', () => {
    mocks.grant = { url: 'https://signed.test/img-1?sig=1' };
    render(
      <IngredientThumbnail alt="Anna" ingredient={ingredient} size={40} />,
    );

    expect(screen.getByText('Anna')).toHaveAttribute(
      'data-src',
      'https://signed.test/img-1?sig=1',
    );
  });

  it('shows a placeholder while the grant has no URL or the ingredient is unknown', () => {
    mocks.grant = { url: null };
    const { rerender } = render(
      <IngredientThumbnail alt="Anna" ingredient={ingredient} size={40} />,
    );
    expect(screen.getByRole('img', { name: 'Anna' })).not.toHaveAttribute(
      'data-src',
    );

    mocks.grant = null;
    rerender(
      <IngredientThumbnail alt="Anna" ingredient={undefined} size={40} />,
    );
    expect(screen.getByRole('img', { name: 'Anna' })).toBeInTheDocument();
  });

  it('shows the first frame of a video through its media grant', () => {
    mocks.grant = { url: 'https://signed.test/videos/vid-1.mp4?sig=1' };
    render(
      <IngredientThumbnail
        alt="Draft video"
        ingredient={videoIngredient}
        size={64}
      />,
    );

    expect(screen.getByLabelText('Draft video')).toHaveAttribute(
      'src',
      'https://signed.test/videos/vid-1.mp4?sig=1#t=0.001',
    );
  });

  it('shows the placeholder when the video fails to load', () => {
    mocks.grant = { url: 'https://signed.test/videos/vid-1.mp4?sig=1' };
    render(
      <IngredientThumbnail
        alt="Draft video"
        ingredient={videoIngredient}
        size={64}
      />,
    );

    fireEvent.error(screen.getByLabelText('Draft video'));

    expect(screen.getByRole('img', { name: 'Draft video' })).toBeVisible();
  });

  it('renders the raster poster image instead of mounting a video element when thumbnailUrl is raster', () => {
    mocks.grant = { url: 'https://signed.test/videos/vid-1.mp4?sig=1' };
    const videoWithPoster = {
      ...videoIngredient,
      thumbnailUrl: 'https://cdn.test/thumbs/vid-1-poster.jpg',
    } as IIngredient;

    const { container } = render(
      <IngredientThumbnail
        alt="Poster video"
        ingredient={videoWithPoster}
        size={64}
      />,
    );

    expect(screen.getByText('Poster video')).toHaveAttribute(
      'data-src',
      'https://cdn.test/thumbs/vid-1-poster.jpg',
    );
    expect(container.querySelector('video')).toBeNull();
  });

  it('falls back to the video first frame if the raster poster fails, then placeholder if video fails', () => {
    mocks.grant = { url: 'https://signed.test/videos/vid-1.mp4?sig=1' };
    const videoWithPoster = {
      ...videoIngredient,
      thumbnailUrl: 'https://cdn.test/thumbs/vid-1-poster.jpg',
    } as IIngredient;

    render(
      <IngredientThumbnail
        alt="Poster fallback video"
        ingredient={videoWithPoster}
        size={64}
      />,
    );

    fireEvent.error(
      screen.getByText('Poster fallback video').querySelector('img') as Element,
    );

    expect(screen.getByLabelText('Poster fallback video')).toHaveAttribute(
      'src',
      'https://signed.test/videos/vid-1.mp4?sig=1#t=0.001',
    );

    fireEvent.error(screen.getByLabelText('Poster fallback video'));
    expect(
      screen.getByRole('img', { name: 'Poster fallback video' }),
    ).toBeVisible();
  });

  it('shows the first frame of a video whose model poster is the generic placeholder', () => {
    mocks.grant = { url: 'https://signed.test/videos/vid-1.mp4?sig=1' };
    const videoWithPlaceholder = {
      ...videoIngredient,
      thumbnailUrl: `${EnvironmentService.assetsEndpoint}/placeholders/portrait.jpg`,
    } as IIngredient;

    const { container } = render(
      <IngredientThumbnail
        alt="Reel"
        ingredient={videoWithPlaceholder}
        size={64}
      />,
    );

    expect(screen.getByLabelText('Reel')).toHaveAttribute(
      'src',
      'https://signed.test/videos/vid-1.mp4?sig=1#t=0.001',
    );
    expect(container.querySelector('img')).toBeNull();
  });

  it('reads the first frame from the ingredient URL when no grant is issued', () => {
    const videoWithoutGrant = {
      ...videoIngredient,
      ingredientUrl: 'https://cdn.test/videos/vid-1.mp4',
      thumbnailUrl: `${EnvironmentService.assetsEndpoint}/placeholders/portrait.jpg`,
    } as IIngredient;

    render(
      <IngredientThumbnail
        alt="Reel"
        ingredient={videoWithoutGrant}
        size={64}
      />,
    );

    expect(screen.getByLabelText('Reel')).toHaveAttribute(
      'src',
      'https://cdn.test/videos/vid-1.mp4#t=0.001',
    );
  });

  it('plays an extensionless video grant instead of passing it to the image', () => {
    mocks.grant = {
      url: 'https://signed.test/ingredients/videos/0a1b2c?sig=1',
    };

    const { container } = render(
      <IngredientThumbnail alt="Reel" ingredient={videoIngredient} size={64} />,
    );

    expect(screen.getByLabelText('Reel')).toHaveAttribute(
      'src',
      'https://signed.test/ingredients/videos/0a1b2c?sig=1#t=0.001',
    );
    expect(container.querySelector('img')).toBeNull();
  });

  it('shows the first frame of a video whose URL has no file extension', () => {
    const extensionless = {
      ...videoIngredient,
      ingredientUrl: 'https://cdn.test/ingredients/videos/0a1b2c3d',
      thumbnailUrl: `${EnvironmentService.assetsEndpoint}/placeholders/portrait.jpg`,
    } as IIngredient;

    const { container } = render(
      <IngredientThumbnail alt="Reel" ingredient={extensionless} size={64} />,
    );

    expect(screen.getByLabelText('Reel')).toHaveAttribute(
      'src',
      'https://cdn.test/ingredients/videos/0a1b2c3d#t=0.001',
    );
    expect(container.querySelector('img')).toBeNull();
  });

  it('keeps the generic placeholder for a video that has no playable file yet', () => {
    const rendering = {
      ...videoIngredient,
      thumbnailUrl: `${EnvironmentService.assetsEndpoint}/placeholders/portrait.jpg`,
    } as IIngredient;

    render(<IngredientThumbnail alt="Reel" ingredient={rendering} size={64} />);

    expect(screen.getByText('Reel')).toHaveAttribute(
      'data-src',
      `${EnvironmentService.assetsEndpoint}/placeholders/portrait.jpg`,
    );
  });

  it('does not bypass a pending media grant with thumbnailUrl on a video', () => {
    mocks.grant = { url: null };
    const videoWithPoster = {
      ...videoIngredient,
      thumbnailUrl: 'https://cdn.test/thumbs/vid-1-poster.jpg',
    } as IIngredient;

    render(
      <IngredientThumbnail
        alt="Pending video"
        ingredient={videoWithPoster}
        size={64}
      />,
    );

    expect(
      screen.getByRole('img', { name: 'Pending video' }),
    ).not.toHaveAttribute('data-src');
  });

  it('fills the positioned parent when no size is given', () => {
    render(<IngredientThumbnail alt="Anna" ingredient={ingredient} />);

    expect(screen.getByText('Anna')).toHaveAttribute('data-fill', 'true');
  });

  it('keeps the placeholder inside a filling parent', () => {
    render(<IngredientThumbnail alt="Anna" ingredient={undefined} />);

    expect(screen.getByRole('img', { name: 'Anna' })).toHaveClass(
      'absolute',
      'inset-0',
    );
  });

  it('prefers raster thumbnailUrl for images and falls back to full-res then placeholder on error', () => {
    const imageWithThumb = {
      ...ingredient,
      thumbnailUrl: 'https://cdn.test/images/img-1-thumb.webp',
    } as IIngredient;

    render(
      <IngredientThumbnail alt="Anna" ingredient={imageWithThumb} size={40} />,
    );

    expect(screen.getByText('Anna')).toHaveAttribute(
      'data-src',
      'https://cdn.test/images/img-1-thumb.webp',
    );

    fireEvent.error(screen.getByText('Anna').querySelector('img') as Element);
    expect(screen.getByText('Anna')).toHaveAttribute(
      'data-src',
      'https://cdn.test/images/img-1.jpg',
    );

    fireEvent.error(screen.getByText('Anna').querySelector('img') as Element);
    expect(screen.getByRole('img', { name: 'Anna' })).toBeVisible();
  });

  it('prefers signed grant.thumbnailUrl over grant.url and falls back to grant.url on error', () => {
    mocks.grant = {
      thumbnailUrl: 'https://signed.test/img-1-thumb.webp?sig=t',
      url: 'https://signed.test/img-1.png?sig=f',
    };

    render(
      <IngredientThumbnail alt="Anna" ingredient={ingredient} size={40} />,
    );

    expect(screen.getByText('Anna')).toHaveAttribute(
      'data-src',
      'https://signed.test/img-1-thumb.webp?sig=t',
    );

    fireEvent.error(screen.getByText('Anna').querySelector('img') as Element);
    expect(screen.getByText('Anna')).toHaveAttribute(
      'data-src',
      'https://signed.test/img-1.png?sig=f',
    );
  });

  it('does not bypass a pending media grant with thumbnailUrl on an image', () => {
    mocks.grant = { url: null };
    const imageWithThumb = {
      ...ingredient,
      thumbnailUrl: 'https://cdn.test/images/img-1-thumb.webp',
    } as IIngredient;

    render(
      <IngredientThumbnail alt="Anna" ingredient={imageWithThumb} size={40} />,
    );

    expect(screen.getByRole('img', { name: 'Anna' })).not.toHaveAttribute(
      'data-src',
    );
  });
});
