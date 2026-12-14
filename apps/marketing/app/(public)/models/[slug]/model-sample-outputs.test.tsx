import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import ModelSampleOutputsSection from './model-sample-outputs';

it('shows a poster and playback controls for a video example', () => {
  const { container } = render(
    <ModelSampleOutputsSection
      modelLabel="Example"
      outputs={[
        {
          category: 'VIDEO',
          cdnUrl: 'https://cdn.test/video.mp4',
          createdAt: '2026-12-10T00:00:00Z',
          duration: 10,
          height: 1280,
          id: 'one',
          modelKey: 'test',
          prompt: null,
          thumbnailUrl: 'https://cdn.test/poster.jpg',
          width: 720,
        },
      ]}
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
