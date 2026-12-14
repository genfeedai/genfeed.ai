import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import PresetExampleMedia from './preset-example-media';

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
