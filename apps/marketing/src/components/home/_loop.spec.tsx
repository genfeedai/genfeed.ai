import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HOME_TREND_ADS } from './_assets';
import HomeLoop from './_loop';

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
}

describe('HomeLoop', () => {
  it('says the product runs the loop around the file', () => {
    render(<HomeLoop />);

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'It does not stop at the file',
      }),
    ).toBeInTheDocument();
  });

  it.each(['Trends', 'Create', 'Publish', 'Analytics'])(
    'names the %s step',
    (title) => {
      render(<HomeLoop />);

      expect(
        screen.getByRole('heading', { level: 3, name: title }),
      ).toBeInTheDocument();
    },
  );

  it('rests on the post live on every channel, before any script runs', () => {
    render(<HomeLoop />);

    const scene = screen.getByTestId('home-publish-scene');
    expect(scene).toHaveAttribute('data-state', 'static');
    expect(scene).toHaveAttribute('data-phase', 'published');
    const channels = screen.getAllByTestId('home-publish-channel');
    expect(channels).toHaveLength(5);
    for (const channel of channels) {
      expect(channel).toHaveAttribute('data-live', 'true');
    }
    expect(screen.getByText('Live on every channel')).toBeInTheDocument();
  });

  it('shows the serum the post is about, in the 4:5 it was made in', () => {
    render(<HomeLoop />);

    const image = screen.getByTestId('home-publish-image');
    expect(decodeURIComponent(image.getAttribute('src') ?? '')).toContain(
      HOME_TREND_ADS[0],
    );
    expect(image.parentElement).toHaveClass('aspect-[4/5]');
  });

  it('lets a visitor write the post again and schedule it to every channel', () => {
    render(<HomeLoop />);

    fireEvent.click(screen.getByRole('button', { name: 'Write another' }));
    expect(screen.getByTestId('home-publish-scene')).toHaveAttribute(
      'data-phase',
      'draft',
    );
    expect(
      screen.getByText('A draft, written on your brand'),
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Schedule' }));
    expect(screen.getByTestId('home-publish-scene')).toHaveAttribute(
      'data-phase',
      'published',
    );
  });

  it('keeps working once the browser has translated the page', () => {
    render(<HomeLoop />);

    // Chrome's translation moves every text node into <font> elements.
    const translate = (name: string) => {
      const button = screen.getByRole('button', { name });
      for (const node of [...button.childNodes]) {
        if (node.nodeType !== Node.TEXT_NODE) continue;
        const font = document.createElement('font');
        node.replaceWith(font);
        font.append(`${node.textContent} (translated)`);
      }
    };

    translate('Write another');
    fireEvent.click(
      screen.getByRole('button', { name: 'Write another (translated)' }),
    );
    translate('Schedule');
    fireEvent.click(
      screen.getByRole('button', { name: 'Schedule (translated)' }),
    );

    expect(screen.getByTestId('home-publish-scene')).toHaveAttribute(
      'data-phase',
      'published',
    );
    expect(
      screen.getByRole('button', { name: 'Write another' }),
    ).toBeInTheDocument();
  });

  describe('when it plays', () => {
    beforeEach(() => {
      vi.useFakeTimers();
      stubObserver();
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    const liveCount = () =>
      screen
        .getAllByTestId('home-publish-channel')
        .filter((channel) => channel.getAttribute('data-live') === 'true')
        .length;

    it('schedules the draft, then puts it live on one channel after another', () => {
      render(<HomeLoop />);

      act(() => notify(true));
      expect(screen.getByTestId('home-publish-scene')).toHaveAttribute(
        'data-phase',
        'draft',
      );
      expect(liveCount()).toBe(0);

      for (const ms of [1500, 1300, 450]) {
        act(() => vi.advanceTimersByTime(ms));
      }
      expect(screen.getByTestId('home-publish-scene')).toHaveAttribute(
        'data-phase',
        'scheduled',
      );
      expect(
        screen.getByText('The same post, scheduled to publish'),
      ).toBeInTheDocument();

      act(() => vi.advanceTimersByTime(1700));
      expect(liveCount()).toBe(1);
      act(() => vi.advanceTimersByTime(380));
      expect(liveCount()).toBe(2);
    });
  });

  it('does not promise results', () => {
    render(<HomeLoop />);

    expect(
      screen.queryByText(/grow|viral|more views|reach/i),
    ).not.toBeInTheDocument();
  });
});
