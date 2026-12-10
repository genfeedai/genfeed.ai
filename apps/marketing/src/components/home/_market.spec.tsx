import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HomeMarket from './_market';

/** The share of the scene that has to show before it plays. */
const SCENE_THRESHOLD = 0.35;

const madeCount = () =>
  screen
    .getAllByTestId('home-trend-ad')
    .filter((ad) => ad.getAttribute('data-made') === 'true').length;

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
    expect(screen.getByText('Trending in skincare')).toBeInTheDocument();
    expect(
      screen.getByText('Trends: what is working in your niche'),
    ).toBeInTheDocument();
  });

  it('rests on a picked trend with its Send remix button, before any script runs', () => {
    render(<HomeMarket />);

    const scene = screen.getByTestId('home-trend-scene');
    expect(scene).toHaveAttribute('data-state', 'static');
    expect(scene).toHaveAttribute('data-page', 'trends');
    expect(
      screen
        .getAllByTestId('home-trend-tile')
        .filter((tile) => tile.getAttribute('data-picked') === 'true'),
    ).toHaveLength(1);
    expect(
      screen.getByRole('button', { name: 'Send remix' }),
    ).toBeInTheDocument();
    expect(screen.getByText('app.genfeed.ai / trends')).toBeInTheDocument();
  });

  it('turns the trend into an ad on the ads page when Send remix is pressed', () => {
    render(<HomeMarket />);

    fireEvent.click(screen.getByRole('button', { name: 'Send remix' }));

    const scene = screen.getByTestId('home-trend-scene');
    expect(scene).toHaveAttribute('data-page', 'ads');
    expect(screen.getByText('app.genfeed.ai / ads')).toBeInTheDocument();
    expect(
      screen.getByText('Ads: the same trends, on your brand'),
    ).toBeInTheDocument();
    expect(
      screen.getAllByText('Glass skin starts with water').length,
    ).toBeGreaterThan(0);
    expect(screen.getByText('On your brand')).toBeInTheDocument();
    expect(screen.getByText('Remixed from')).toBeInTheDocument();
    expect(madeCount()).toBe(1);
  });

  it('goes back to the wall for the next trend, and that trend makes the next ad', () => {
    render(<HomeMarket />);

    fireEvent.click(screen.getByRole('button', { name: 'Send remix' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remix another' }));
    expect(screen.getByTestId('home-trend-scene')).toHaveAttribute(
      'data-page',
      'trends',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Send remix' }));
    expect(
      screen.getAllByText('Skin cycling, made simple').length,
    ).toBeGreaterThan(0);
    expect(madeCount()).toBe(2);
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

    const phase = () =>
      screen.getByTestId('home-trend-scene').getAttribute('data-phase');

    it('picks a trend, presses Send remix and moves to the ads page, one trend at a time', () => {
      render(<HomeMarket />);

      act(() => notify(true));
      expect(screen.getByTestId('home-trend-scene')).toHaveAttribute(
        'data-state',
        'play',
      );
      expect(phase()).toBe('browse');

      act(() => vi.advanceTimersByTime(1100));
      expect(phase()).toBe('select');

      act(() => vi.advanceTimersByTime(1700));
      expect(phase()).toBe('press');

      act(() => vi.advanceTimersByTime(500));
      expect(phase()).toBe('ads');
      expect(madeCount()).toBe(1);

      // Each step's timer starts once the step has rendered.
      for (const ms of [3400, 1100, 1700, 500]) {
        act(() => vi.advanceTimersByTime(ms));
      }
      expect(phase()).toBe('ads');
      expect(madeCount()).toBe(2);
    });

    it('goes back to its resting picture when it leaves the screen', () => {
      render(<HomeMarket />);

      act(() => notify(true));
      expect(phase()).toBe('browse');

      act(() => notify(false));
      expect(phase()).toBe('select');
      expect(screen.getByTestId('home-trend-scene')).toHaveAttribute(
        'data-state',
        'static',
      );
    });

    it('does not play for someone who asks for less motion', () => {
      const matchMedia = window.matchMedia;
      window.matchMedia = ((query: string) => ({
        addEventListener: () => undefined,
        matches: true,
        media: query,
        removeEventListener: () => undefined,
      })) as unknown as typeof window.matchMedia;

      render(<HomeMarket />);
      act(() => notify(true));

      expect(phase()).toBe('select');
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
