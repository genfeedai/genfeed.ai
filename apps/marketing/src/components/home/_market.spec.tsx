import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import HomeMarket from './_market';

describe('HomeMarket', () => {
  it('sells starting from what already works', () => {
    render(<HomeMarket />);

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'Start from what is already working',
      }),
    ).toBeInTheDocument();
  });

  it('names what every account gets and what a plan adds', () => {
    render(<HomeMarket />);

    expect(
      screen.getByText(
        'The shared market trends feed, a trend scan and a competitor ad scan of your own (1 a week each), and saving and remixing what they find.',
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /more scans: 5 a day on pro, 25 a day on scale\. watched competitors rescanned for you, and trend videos that play inside genfeed\./i,
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See plans' })).toHaveAttribute(
      'href',
      '/pricing',
    );
  });

  it('shows the real Trends and Ads pages, each with a text alternative', () => {
    render(<HomeMarket />);

    const images = screen.getAllByRole('img');
    expect(images).toHaveLength(2);
    expect(images[0]).toHaveAttribute(
      'src',
      expect.stringContaining('/assets/site/home/app/trends-dark.webp'),
    );
    expect(images[1]).toHaveAttribute(
      'src',
      expect.stringContaining('/assets/site/home/app/ads-dark.webp'),
    );
    for (const image of images) {
      expect(image).toHaveAccessibleName(/Genfeed app/);
      expect(image).toHaveAttribute('loading', 'lazy');
    }
  });

  it('does not promise results', () => {
    render(<HomeMarket />);

    expect(
      screen.queryByText(/grow|viral|more views|followers/i),
    ).not.toBeInTheDocument();
  });
});
