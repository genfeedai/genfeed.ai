import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { metaLineText } from '@ui/typography/meta-line.testing';
import { HOME_CAMPAIGN_EN } from '@website-src/i18n/copy/home.en';
import type { ImgHTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import HomeProduct from './_product';

vi.mock('next/image', () => ({
  default: ({
    fill: _fill,
    ...props
  }: ImgHTMLAttributes<HTMLImageElement> & {
    'data-draft'?: string;
    fill?: boolean;
  }) => (
    <span
      aria-label={props.alt ?? ''}
      data-draft={props['data-draft']}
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

    // Three media stills (video, images, presenter) and three ad frames, for
    // each of the two campaigns.
    expect(screen.getAllByRole('img')).toHaveLength(12);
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
    expect(screen.getAllByText('Maison Dune')).toHaveLength(4);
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
    expect(screen.getAllByText('Shop now')).toHaveLength(2);
    expect(
      screen.getByText(metaLineText('9:16 · 1:1 · 16:9')),
    ).toBeInTheDocument();
  });

  it('opens on a finished campaign, with a draft of each campaign in every tile', () => {
    render(<HomeProduct />);

    const scene = screen.getByTestId('home-brief-scene');
    expect(scene).toHaveAttribute('data-phase', 'first');
    expect(scene).toHaveAttribute('data-state', 'static');

    const tiles = within(scene).getAllByRole('listitem');
    expect(tiles).toHaveLength(8);
    for (const tile of tiles) {
      expect(tile.querySelector('[data-draft="first"]')).not.toBeNull();
      expect(tile.querySelector('[data-draft="next"]')).not.toBeNull();
    }
  });

  it.each([
    [
      'de',
      'Bring den Sonnenstick für den Sommer auf den Markt.',
      'Der Sonnenschutz-Schritt, den alle vergessen',
      'Sonnenpflege für die Tasche',
    ],
    [
      'es',
      'Lanza la barra solar para el verano.',
      'El paso solar que todo el mundo olvida',
      'Cuidado solar de bolsillo',
    ],
    [
      'fr',
      'Lance le stick solaire pour l’été.',
      'Le geste solaire que tout le monde oublie',
      'Le solaire qui tient en poche',
    ],
  ] as const)(
    'opens on the first campaign in the language of the page (%s)',
    (locale, request, headline, subject) => {
      render(<HomeProduct locale={locale} />);

      const scene = within(screen.getByTestId('home-brief-scene'));
      expect(scene.getByText(new RegExp(request))).toBeInTheDocument();
      expect(scene.getByText(headline)).toBeInTheDocument();
      expect(scene.getByText(subject)).toBeInTheDocument();
    },
  );

  it('never fades the board or a tile in from nothing', () => {
    render(<HomeProduct campaign={HOME_CAMPAIGN_EN} />);

    const scene = screen.getByTestId('home-brief-scene');
    expect(scene.querySelectorAll('[data-reveal]')).toHaveLength(0);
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

    it('plays once, even off screen, and stays on the second campaign', () => {
      render(<HomeProduct campaign={HOME_CAMPAIGN_EN} />);
      const scene = screen.getByTestId('home-brief-scene');
      act(() => notify(true));
      act(() => vi.advanceTimersByTime(2200));
      expect(scene).toHaveAttribute('data-phase', 'ask');
      act(() => notify(false));
      expect(scene).toHaveAttribute('data-phase', 'ask');
      for (const ms of [1500, 450, 1700]) {
        act(() => vi.advanceTimersByTime(ms));
      }
      expect(scene).toHaveAttribute('data-phase', 'done');
      expect(scene).toHaveAttribute('data-state', 'static');
      act(() => notify(true));
      act(() => vi.advanceTimersByTime(7000));
      expect(scene).toHaveAttribute('data-phase', 'done');
      expect(scene).toHaveAttribute('data-state', 'static');
    });

    it('shows the prompt and the clip of the campaign on the board', () => {
      vi.stubGlobal('matchMedia', () => ({ matches: false }));
      render(<HomeProduct campaign={HOME_CAMPAIGN_EN} />);
      const button = screen.getByRole('button', {
        name: 'Example prompt for Short-form video',
      });
      fireEvent.click(button);
      expect(button).toHaveTextContent(HOME_CAMPAIGN_EN.openingPrompts.video);
      expect(button.querySelector('video')).toBeNull();
      fireEvent.keyDown(button, { key: 'Escape' });

      act(() => notify(true));
      for (const ms of [2200, 1500, 450, 1700]) {
        act(() => vi.advanceTimersByTime(ms));
      }
      fireEvent.click(button);
      expect(button).toHaveTextContent(HOME_CAMPAIGN_EN.prompts.video);
      expect(button.querySelector('video')).not.toBeNull();
    });

    it('lets visitors inspect a sample prompt even with reduced motion', () => {
      vi.stubGlobal('matchMedia', () => ({ matches: true }));
      render(<HomeProduct campaign={HOME_CAMPAIGN_EN} />);
      const button = screen.getByRole('button', {
        name: 'Example prompt for Posts',
      });
      fireEvent.click(button);
      expect(button).toHaveAttribute('aria-expanded', 'true');
      expect(button).toHaveTextContent(HOME_CAMPAIGN_EN.openingPrompts.posts);
      fireEvent.keyDown(button, { key: 'Escape' });
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(screen.getByTestId('home-brief-scene')).toHaveAttribute(
        'data-phase',
        'first',
      );
    });

    it('holds the first campaign, types the next request, sends it, then swaps the drafts', () => {
      render(<HomeProduct />);
      const scene = screen.getByTestId('home-brief-scene');

      act(() => notify(true));
      expect(scene).toHaveAttribute('data-phase', 'first');

      for (const [ms, phase] of [
        [2200, 'ask'],
        [1500, 'send'],
        [450, 'make'],
        [1700, 'done'],
      ] as const) {
        act(() => vi.advanceTimersByTime(ms));
        expect(scene).toHaveAttribute('data-phase', phase);
      }
    });
  });
});
