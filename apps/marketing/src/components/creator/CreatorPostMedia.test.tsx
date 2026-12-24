import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import CreatorPostMedia from './CreatorPostMedia';

describe('CreatorPostMedia', () => {
  it('shows a single image under the post title', () => {
    render(
      <CreatorPostMedia
        alt="Launch day"
        media={[
          { id: 'a', kind: 'image', url: 'https://cdn.genfeed.ai/a.png' },
        ]}
      />,
    );

    expect(screen.getByRole('img', { name: 'Launch day' })).toHaveAttribute(
      'src',
      'https://cdn.genfeed.ai/a.png',
    );
  });

  it('serves the permanent resized address when the post is named', () => {
    render(
      <CreatorPostMedia
        alt="Launch day"
        media={[
          { id: 'a', kind: 'image', url: 'https://cdn.genfeed.ai/a.png' },
        ]}
        rendition={{ handle: 'shayla', postId: 'post-1' }}
      />,
    );

    const picture = screen.getByRole('img', { name: 'Launch day' });
    expect(picture).toHaveAttribute(
      'src',
      '/@shayla/posts/post-1/media/a/1280.webp',
    );
    expect(picture.getAttribute('srcset')).toContain(
      '/@shayla/posts/post-1/media/a/320.webp 320w',
    );
  });

  it('plays a video from its permanent address, so a cached page never holds an expired link', () => {
    const { container } = render(
      <CreatorPostMedia
        alt="Launch day"
        media={[
          {
            id: 'clip',
            kind: 'video',
            url: 'https://cdn.genfeed.ai/public/media/org/b.mp4?Expires=1&Signature=old',
          },
        ]}
        rendition={{ handle: 'shayla', postId: 'post-1' }}
      />,
    );

    expect(container.querySelector('video')).toHaveAttribute(
      'src',
      '/@shayla/posts/post-1/media/clip/video',
    );
  });

  it('holds a phone-video box until the size is known, and the real one when it is', () => {
    const video = { id: 'b', kind: 'video' as const, url: '/b.mp4' };
    const { container, rerender } = render(
      <CreatorPostMedia alt="Launch day" media={[video]} />,
    );
    expect(container.querySelector('video')?.style.aspectRatio).toBe(
      'auto 9 / 16',
    );

    rerender(
      <CreatorPostMedia
        alt="Launch day"
        media={[{ ...video, height: 1080, width: 1920 }]}
      />,
    );
    expect(container.querySelector('video')?.style.aspectRatio).toBe(
      'auto 1920 / 1080',
    );
  });

  it('numbers several items and plays videos inline', () => {
    const { container } = render(
      <CreatorPostMedia
        alt="Launch day"
        media={[
          { id: 'a', kind: 'image', url: 'https://cdn.genfeed.ai/a.png' },
          { id: 'b', kind: 'video', url: 'https://cdn.genfeed.ai/b.mp4' },
        ]}
      />,
    );

    expect(
      screen.getByRole('img', { name: 'Launch day (1)' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Play video' }),
    ).toBeInTheDocument();
    expect(container.querySelector('video')).toHaveAttribute(
      'aria-label',
      'Launch day (video 2)',
    );
  });

  it('lets a reader step through a carousel of images', async () => {
    render(
      <CreatorPostMedia
        alt="Winter carousel"
        media={[
          { id: 'a', kind: 'image', url: 'https://cdn.genfeed.ai/a.png' },
          { id: 'b', kind: 'image', url: 'https://cdn.genfeed.ai/b.png' },
          { id: 'c', kind: 'image', url: 'https://cdn.genfeed.ai/c.png' },
        ]}
      />,
    );

    expect(screen.getByRole('region', { name: 'Media' })).toHaveAttribute(
      'aria-roledescription',
      'carousel',
    );
    expect(screen.getAllByRole('img')).toHaveLength(3);
    expect(
      screen.getByRole('button', { name: 'Next slide' }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Previous slide' }),
    ).toBeDisabled();
  });

  it('renders nothing for a text post', () => {
    const { container } = render(<CreatorPostMedia alt="Note" media={[]} />);

    expect(container).toBeEmptyDOMElement();
  });
});
