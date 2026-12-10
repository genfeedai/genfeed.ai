import { act, render, screen } from '@testing-library/react';
import HomeAgents from '@web-components/home/_agents';
import type { ImgHTMLAttributes } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next/image', () => ({
  default: ({
    unoptimized: _unoptimized,
    ...props
  }: ImgHTMLAttributes<HTMLImageElement> & { unoptimized?: boolean }) => (
    <span data-src={typeof props.src === 'string' ? props.src : undefined} />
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

describe('HomeAgents', () => {
  it('tells visitors to start in their agent and review in the dashboard', () => {
    render(<HomeAgents />);

    expect(
      screen.getByRole('heading', { level: 2, name: 'Start in your agent' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Add Genfeed over MCP and work where you already work. The dashboard is where you review drafts, publish and see what worked.',
      ),
    ).toBeInTheDocument();
  });

  it.each([
    ['Claude', '/claude'],
    ['OpenAI', '/chatgpt'],
    ['Cursor', '/cursor'],
    ['Gemini CLI', '/gemini'],
    ['OpenClaw', '/openclaw'],
    ['Hermes', '/hermes'],
    ['Grok', '/grok'],
    ['Meta Muse', '/muse'],
  ])('links %s to its install page at %s', (name, href) => {
    render(<HomeAgents />);

    expect(screen.getByRole('link', { name })).toHaveAttribute('href', href);
  });

  it('lists the agent families under the section heading', () => {
    render(<HomeAgents />);

    expect(screen.getByRole('list')).toHaveAttribute(
      'aria-labelledby',
      'home-agents-heading',
    );
    expect(screen.getAllByRole('listitem')).toHaveLength(8);
  });

  it('marks no agent as connected at rest', () => {
    render(<HomeAgents />);

    expect(
      screen
        .getAllByRole('listitem')
        .filter((item) => item.hasAttribute('data-connected')),
    ).toHaveLength(0);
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

    const connected = () =>
      screen
        .getAllByRole('listitem')
        .filter((item) => item.getAttribute('data-connected') === 'true')
        .map((item) => item.textContent);

    it('connects the agents one after another', () => {
      render(<HomeAgents />);

      act(() => notify(true));
      expect(connected()).toEqual([expect.stringContaining('Claude')]);

      act(() => vi.advanceTimersByTime(1400));
      expect(connected()).toEqual([expect.stringContaining('OpenAI')]);
    });
  });
});
