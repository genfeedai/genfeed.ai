import { act, fireEvent, render, screen } from '@testing-library/react';
import { metaLineText } from '@ui/typography/meta-line.testing';
import { HOME_CAMPAIGN_EN } from '@website-src/i18n/copy/home.en';
import type { ImgHTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

/** The share of the scene that has to show before it plays. */
const SCENE_THRESHOLD = 0.35;

let notify: (isIntersecting: boolean) => void = () => undefined;

function stubObserver(): void {
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(
        callback: IntersectionObserverCallback,
        options?: IntersectionObserverInit,
      ) {
        if (options?.threshold === SCENE_THRESHOLD) {
          notify = (isIntersecting) =>
            callback(
              [{ isIntersecting } as IntersectionObserverEntry],
              this as unknown as IntersectionObserver,
            );
        }
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
}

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
    expect(
      screen.getByText(metaLineText('9:16 · 1:1 · 16:9')),
    ).toBeInTheDocument();
  });

  it('rests on the finished brief, with every draft on the board', () => {
    render(<HomeProduct />);

    const scene = screen.getByTestId('home-brief-scene');
    expect(scene).toHaveAttribute('data-phase', 'done');
    expect(scene).toHaveAttribute('data-state', 'static');
  });

  describe('when the brief plays', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      stubObserver();
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    it('keeps the campaign hero complete after a full cycle and re-entry', () => {
      render(<HomeProduct campaign={HOME_CAMPAIGN_EN} />);
      const scene = screen.getByTestId('home-brief-scene');
      act(() => notify(true));
      act(() => vi.advanceTimersByTime(1200));
      expect(scene).toHaveAttribute('data-phase', 'make');
      act(() => notify(true));
      expect(scene).toHaveAttribute('data-phase', 'make');
      act(() => vi.advanceTimersByTime(7000));
      expect(scene).toHaveAttribute('data-phase', 'done');
      expect(scene).toHaveAttribute('data-state', 'static');
      act(() => notify(false));
      act(() => notify(true));
      expect(scene).toHaveAttribute('data-phase', 'done');
      expect(scene).toHaveAttribute('data-state', 'static');
    });

    it('lets visitors inspect a sample prompt even with reduced motion', () => {
      vi.stubGlobal('matchMedia', () => ({ matches: true }));
      render(<HomeProduct campaign={HOME_CAMPAIGN_EN} />);
      const button = screen.getByRole('button', {
        name: 'Example prompt for Posts',
      });
      fireEvent.click(button);
      expect(button).toHaveAttribute('aria-expanded', 'true');
      expect(button).toHaveTextContent(
        'Write a launch post for X and LinkedIn.',
      );
      fireEvent.keyDown(button, { key: 'Escape' });
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByTestId('home-brief-scene')).toHaveAttribute(
        'data-phase',
        'done',
      );
    });

    it('fades the board out, types the ask, makes the drafts, then rests', () => {
      render(<HomeProduct />);
      const scene = screen.getByTestId('home-brief-scene');

      act(() => notify(true));
      expect(scene).toHaveAttribute('data-phase', 'out');

      act(() => vi.advanceTimersByTime(400));
      expect(scene).toHaveAttribute('data-phase', 'blank');

      act(() => vi.advanceTimersByTime(80));
      expect(scene).toHaveAttribute('data-phase', 'ask');

      act(() => vi.advanceTimersByTime(650));
      expect(scene).toHaveAttribute('data-phase', 'make');

      act(() => vi.advanceTimersByTime(1600));
      expect(scene).toHaveAttribute('data-phase', 'done');

      act(() => notify(false));
      expect(scene).toHaveAttribute('data-state', 'static');
    });
  });
});
