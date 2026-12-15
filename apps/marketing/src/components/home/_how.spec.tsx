// biome-ignore assist/source/organizeImports: External packages precede project aliases.
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomeHow from '@web-components/home/_how';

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

/** A faded-out class anywhere in the scene is a blank a visitor would see. */
function expectNothingHidden(): void {
  const scene = screen.getByTestId('home-how-scene');
  expect(scene.querySelectorAll('.opacity-0, [data-reveal]')).toHaveLength(0);
}

describe('HomeHow', () => {
  it('renders the section heading', () => {
    render(<HomeHow />);

    expect(
      screen.getByRole('heading', {
        level: 2,
        name: /connect, ask, review/i,
      }),
    ).toBeInTheDocument();
  });

  it.each(['Connect', 'Ask', 'Review'])('names the %s step', (title) => {
    render(<HomeHow />);

    expect(
      screen.getByRole('heading', { level: 3, name: title }),
    ).toBeInTheDocument();
  });

  it('sends review and results to the dashboard', () => {
    render(<HomeHow />);

    expect(
      screen.getByText(
        'Open the dashboard to approve drafts, publish to your channels and see what worked.',
      ),
    ).toBeInTheDocument();
  });

  it('renders the three steps as an ordered list', () => {
    render(<HomeHow />);

    expect(screen.getByRole('list')).toHaveAttribute(
      'aria-labelledby',
      'home-workflow-heading',
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('opens with every card filled in, before anything has run', () => {
    render(<HomeHow />);

    expect(screen.getByTestId('home-how-scene')).toHaveAttribute(
      'data-phase',
      'start',
    );
    expect(screen.getAllByText('Needs review')).toHaveLength(4);
    expectNothingHidden();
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

    it('connects the agent first, then lands every draft for review before it moves on', () => {
      render(<HomeHow />);

      act(() => notify(true));
      expect(screen.queryByText('Connected')).not.toBeInTheDocument();

      act(() => vi.advanceTimersByTime(900));
      expect(screen.getByText('Connected')).toBeInTheDocument();

      for (const ms of [1500, 1400, 1700]) {
        act(() => vi.advanceTimersByTime(ms));
      }
      expect(screen.getByTestId('home-how-scene')).toHaveAttribute(
        'data-phase',
        'review',
      );
      expect(screen.getAllByText('Needs review')).toHaveLength(4);
      expect(screen.queryByText('Published')).not.toBeInTheDocument();

      act(() => vi.advanceTimersByTime(1500));
      expect(screen.getByText('Published')).toBeInTheDocument();
    });

    it('keeps every card filled at each step, then stays finished', () => {
      render(<HomeHow />);

      act(() => notify(true));
      for (const ms of [900, 1500, 1400, 1700, 1500]) {
        expectNothingHidden();
        act(() => vi.advanceTimersByTime(ms));
      }

      act(() => notify(false));
      act(() => notify(true));
      act(() => vi.advanceTimersByTime(60_000));
      expect(screen.getByTestId('home-how-scene')).toHaveAttribute(
        'data-phase',
        'done',
      );
      expect(screen.getByText('Connected')).toBeInTheDocument();
      expect(screen.getByText('Scheduled')).toBeInTheDocument();
      expectNothingHidden();
    });
  });
});
