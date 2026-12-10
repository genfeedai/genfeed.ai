import { render, screen } from '@testing-library/react';
import type { ImgHTMLAttributes } from 'react';
import { describe, expect, it, vi } from 'vitest';
import HomeProduct from './_product';

vi.mock('next/image', () => ({
  default: ({
    fill: _fill,
    ...props
  }: ImgHTMLAttributes<HTMLImageElement> & { fill?: boolean }) => (
    <span
      aria-label={props.alt ?? ''}
      data-src={typeof props.src === 'string' ? props.src : undefined}
      role="img"
    />
  ),
}));

describe('HomeProduct', () => {
  it('says Genfeed covers all content, not only video', () => {
    render(<HomeProduct />);

    expect(screen.getByText('Not just video')).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'One agent for all your content',
      }),
    ).toBeInTheDocument();
    expect(screen.getByTestId('home-product-workspace')).toBeInTheDocument();
    expect(screen.getByText('8 drafts ready for review')).toBeInTheDocument();
  });

  it.each([
    ['Short-form video', 'Reels, TikTok, Shorts'],
    ['Posts', 'X, LinkedIn, Threads'],
    ['Images', 'Instagram, Pinterest, your store'],
    ['Presenter video', 'One face, one voice'],
    ['Articles', 'Your blog'],
    ['Newsletters', 'Your list'],
    ['Ads', 'Every ratio, ready for the ad account'],
    ['Voice', 'Voice-overs and podcasts'],
  ])('shows %s and where it ships', (label, destination) => {
    render(<HomeProduct />);

    expect(screen.getByText(label)).toBeInTheDocument();
    expect(screen.getByText(destination)).toBeInTheDocument();
  });

  it('uses the existing generated stills for the media pieces, and the ad in three ratios', () => {
    render(<HomeProduct />);

    // Three media stills (video, images, presenter) and three ad frames.
    expect(screen.getAllByRole('img')).toHaveLength(6);
  });

  it('writes the post, article and newsletter out in full instead of leaving the tile bare', () => {
    render(<HomeProduct />);

    expect(
      screen.getByText(
        'Your skin drinks first. Eight hours of hydration in one step. Out Friday.',
      ),
    ).toBeVisible();
    expect(
      screen.getByText(
        'The Dune Hydra Serum is out Friday. Eight hours of hydration, one step.',
      ),
    ).toBeInTheDocument();
    expect(screen.getAllByText('Maison Dune')).toHaveLength(2);
    expect(
      screen.getByText('Why hydration starts before moisturizer'),
    ).toBeVisible();
    expect(
      screen.getByText(
        'Dry skin is rarely a moisturizer problem. It starts one step earlier.',
      ),
    ).toBeVisible();
    expect(screen.getByText('5 min read')).toBeVisible();
    expect(screen.getByText('The serum lands Friday')).toBeVisible();
    expect(
      screen.getByText('Eight hours of hydration, in one step.'),
    ).toBeVisible();
    expect(screen.getByText('Shop the serum')).toBeVisible();
  });

  it('gives the ad its own words, on the frames big enough to hold them', () => {
    render(<HomeProduct />);

    expect(
      screen.getAllByText('Eight hours of hydration. One step.'),
    ).toHaveLength(2);
    expect(screen.getByText('Shop now')).toBeInTheDocument();
    expect(screen.getByText('9:16 · 1:1 · 16:9')).toBeInTheDocument();
  });
});
