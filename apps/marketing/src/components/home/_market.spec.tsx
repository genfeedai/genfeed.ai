import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HomeMarket from './_market';

/** The share of the scene that has to show before it plays. */
const SCENE_THRESHOLD = 0.35;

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

  it('shows a wall of trending videos, three of them picked', () => {
    render(<HomeMarket />);

    const tiles = screen.getAllByTestId('home-trend-tile');
    expect(tiles).toHaveLength(11);
    expect(tiles.filter((tile) => tile.hasAttribute('data-pick'))).toHaveLength(
      3,
    );
    expect(screen.getByText('Trending in skincare')).toBeInTheDocument();
    expect(
      screen.getByText('Trends: what is working in your niche'),
    ).toBeInTheDocument();
  });

  it('shows the three ads made from the picks, finished, before any script runs', () => {
    render(<HomeMarket />);

    expect(screen.getByTestId('home-trend-scene')).toHaveAttribute(
      'data-state',
      'static',
    );
    const ads = screen.getAllByTestId('home-trend-ad');
    expect(ads).toHaveLength(3);
    for (const ad of ads) {
      expect(ad).toHaveAttribute('data-made', 'true');
    }
    expect(screen.getByText('Glass skin starts with water')).toBeVisible();
    expect(screen.getByText('Skin cycling, made simple')).toBeVisible();
    expect(screen.getByText('Barrier care for tonight')).toBeVisible();
    expect(screen.getAllByText('On your brand')).toHaveLength(3);
    expect(
      screen.getByText('Ads: the same trends, on your brand'),
    ).toBeInTheDocument();
  });

  describe('when it plays', () => {
    let notify: (isIntersecting: boolean) => void = () => undefined;

    beforeEach(() => {
      vi.useFakeTimers();
      vi.stubGlobal(
        'IntersectionObserver',
        class {
          constructor(
            callback: IntersectionObserverCallback,
            options?: IntersectionObserverInit,
          ) {
            // Next's Link makes observers of its own; only the scene's is driven.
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
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    const madeCount = () =>
      screen
        .getAllByTestId('home-trend-ad')
        .filter((ad) => ad.getAttribute('data-made') === 'true').length;

    it('empties the ads, then fills them one trend at a time', () => {
      render(<HomeMarket />);

      act(() => notify(true));
      expect(screen.getByTestId('home-trend-scene')).toHaveAttribute(
        'data-state',
        'play',
      );
      expect(madeCount()).toBe(0);

      act(() => vi.advanceTimersByTime(500));
      expect(
        screen
          .getAllByTestId('home-trend-tile')
          .filter((tile) => tile.getAttribute('data-active') === 'true')
          .map((tile) => tile.getAttribute('data-pick')),
      ).toEqual(['0']);

      act(() => vi.advanceTimersByTime(2000));
      expect(madeCount()).toBe(1);

      act(() => vi.advanceTimersByTime(3400));
      expect(madeCount()).toBe(2);

      act(() => vi.advanceTimersByTime(3400));
      expect(madeCount()).toBe(3);
    });

    it('goes back to the finished picture when it leaves the screen', () => {
      render(<HomeMarket />);

      act(() => notify(true));
      expect(madeCount()).toBe(0);

      act(() => notify(false));
      expect(madeCount()).toBe(3);
      expect(screen.getByTestId('home-trend-scene')).toHaveAttribute(
        'data-state',
        'static',
      );
    });

    it('stays the finished picture for someone who asks for less motion', () => {
      const matchMedia = window.matchMedia;
      window.matchMedia = ((query: string) => ({
        addEventListener: () => undefined,
        matches: true,
        media: query,
        removeEventListener: () => undefined,
      })) as unknown as typeof window.matchMedia;

      render(<HomeMarket />);
      act(() => notify(true));

      expect(madeCount()).toBe(3);
      expect(screen.getByTestId('home-trend-scene')).toHaveAttribute(
        'data-state',
        'static',
      );
      window.matchMedia = matchMedia;
    });
  });

  it('does not promise results', () => {
    render(<HomeMarket />);

    expect(
      screen.queryByText(/grow|viral|more views|followers/i),
    ).not.toBeInTheDocument();
  });
});
