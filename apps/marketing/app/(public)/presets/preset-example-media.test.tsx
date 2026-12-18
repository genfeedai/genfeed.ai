import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import PresetExampleMedia, { PresetCardPicture } from './preset-example-media';

describe('PresetExampleMedia', () => {
  it('shows a poster and playback controls for a video example', () => {
    const { container } = render(
      <PresetExampleMedia
        example={{
          alt: 'A winter scene',
          aspectRatio: '9:16',
          mediaType: 'video',
          posterUrl: 'https://cdn.test/poster.jpg',
          url: 'https://cdn.test/video.mp4',
        }}
      />,
    );
    expect(
      screen.getByRole('button', { name: 'Play video' }),
    ).toBeInTheDocument();
    expect(container.querySelector('video')).toHaveAttribute(
      'poster',
      'https://cdn.test/poster.jpg',
    );
  });

  it('renders an image example with its alt text and CDN src', () => {
    render(
      <PresetExampleMedia
        example={{
          alt: 'A clean YouTube thumbnail',
          aspectRatio: '16:9',
          mediaType: 'image',
          url: 'https://cdn.genfeed.ai/presets/studio-youtube-thumbnail.png',
        }}
      />,
    );

    const img = screen.getByRole('img', { name: 'A clean YouTube thumbnail' });
    expect(img).toHaveAttribute(
      'src',
      'https://cdn.genfeed.ai/presets/studio-youtube-thumbnail.png',
    );
  });

  it('renders a photo-edit example with Before and After images', () => {
    render(
      <PresetExampleMedia
        example={{
          alt: 'Subject cut out cleanly on transparent background',
          aspectRatio: '1:1',
          mediaType: 'image',
          sourceUrl:
            'https://cdn.genfeed.ai/presets/studio-edit-remove-background-before.png',
          url: 'https://cdn.genfeed.ai/presets/studio-edit-remove-background.png',
        }}
      />,
    );

    expect(screen.getByText('Before')).toBeInTheDocument();
    expect(screen.getByText('After')).toBeInTheDocument();
    expect(
      screen.getByRole('img', { name: 'The photo before the preset' }),
    ).toHaveAttribute(
      'src',
      'https://cdn.genfeed.ai/presets/studio-edit-remove-background-before.png',
    );
    expect(
      screen.getByRole('img', {
        name: 'Subject cut out cleanly on transparent background',
      }),
    ).toHaveAttribute(
      'src',
      'https://cdn.genfeed.ai/presets/studio-edit-remove-background.png',
    );
  });
});

describe('PresetCardPicture', () => {
  it('uses the video poster when present and never loads a video tag', () => {
    const { container } = render(
      <PresetCardPicture
        coverUrl="https://cdn.genfeed.ai/assets/cards/presets/studio-meme.webp"
        example={{
          alt: 'A reaction meme clip',
          aspectRatio: '9:16',
          mediaType: 'video',
          posterUrl: 'https://cdn.genfeed.ai/presets/studio-meme-poster.jpg',
          url: 'https://cdn.genfeed.ai/presets/studio-meme.mp4',
        }}
        label="Meme"
      />,
    );

    expect(container.querySelector('video')).toBeNull();
    expect(
      screen.getByRole('img', { name: 'Meme example: A reaction meme clip' }),
    ).toHaveAttribute(
      'src',
      'https://cdn.genfeed.ai/presets/studio-meme-poster.jpg',
    );
  });

  it('falls back to catalog coverUrl for a video example without a posterUrl instead of putting an mp4 in img', () => {
    render(
      <PresetCardPicture
        coverUrl="https://cdn.genfeed.ai/assets/cards/presets/studio-meme.webp"
        example={{
          alt: 'A reaction meme clip',
          aspectRatio: '9:16',
          mediaType: 'video',
          url: 'https://cdn.genfeed.ai/presets/studio-meme.mp4',
        }}
        label="Meme"
      />,
    );

    expect(
      screen.getByRole('img', { name: 'Meme example: A reaction meme clip' }),
    ).toHaveAttribute(
      'src',
      'https://cdn.genfeed.ai/assets/cards/presets/studio-meme.webp',
    );
  });

  it('omits img when a video example has neither posterUrl nor coverUrl', () => {
    const { container } = render(
      <PresetCardPicture
        example={{
          alt: 'A reaction meme clip',
          aspectRatio: '9:16',
          mediaType: 'video',
          url: 'https://cdn.genfeed.ai/presets/studio-meme.mp4',
        }}
        label="Meme"
      />,
    );

    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('video')).toBeNull();
  });
});
