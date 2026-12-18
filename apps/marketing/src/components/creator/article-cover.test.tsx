import { render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import ArticleCover from './article-cover';

it('keeps the headline in a landscape cover and uses the bare scene behind a portrait tile title', () => {
  const props = {
    seed: 'ai-image-prompt-templates',
    label: 'Image prompts',
    coverImageUrl:
      'https://cdn.genfeed.ai/assets/cards/articles/card-0003.webp',
  };
  const { rerender } = render(<ArticleCover {...props} />);
  const imageSource = () =>
    decodeURIComponent(
      screen.getByAltText('Image prompts cover').getAttribute('src') ?? '',
    );
  expect(imageSource()).toContain('/og/card-0003');
  rerender(<ArticleCover {...props} isCompact />);
  expect(imageSource()).toContain(
    'https://cdn.genfeed.ai/assets/og/giants/pencil.jpg',
  );
  rerender(
    <ArticleCover
      {...props}
      isCompact
      coverImageUrl="https://cdn.genfeed.ai/custom.webp"
    />,
  );
  expect(imageSource()).toContain('https://cdn.genfeed.ai/custom.webp');
});
