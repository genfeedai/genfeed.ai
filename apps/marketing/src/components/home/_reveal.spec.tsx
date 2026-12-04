// biome-ignore assist/source/organizeImports: External packages precede project aliases.
import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import HomeContent from '@public/(home)/home-content';
import HomeReveal, {
  HOME_REVEAL_ANIMATIONS,
} from '@web-components/home/_reveal';

interface ObserverRecord {
  callback: IntersectionObserverCallback;
  observed: Set<Element>;
}

const observers: ObserverRecord[] = [];

class MockIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null = null;
  readonly rootMargin = '0px';
  readonly thresholds: readonly number[] = [0];
  private readonly record: ObserverRecord;

  constructor(callback: IntersectionObserverCallback) {
    this.record = { callback, observed: new Set() };
    observers.push(this.record);
  }

  disconnect(): void {
    this.record.observed.clear();
  }

  observe(target: Element): void {
    this.record.observed.add(target);
  }

  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }

  unobserve(target: Element): void {
    this.record.observed.delete(target);
  }
}

function intersect(target: Element): void {
  for (const record of observers) {
    if (!record.observed.has(target)) continue;
    record.callback(
      [
        {
          boundingClientRect: target.getBoundingClientRect(),
          intersectionRatio: 1,
          intersectionRect: target.getBoundingClientRect(),
          isIntersecting: true,
          rootBounds: null,
          target,
          time: 0,
        } as IntersectionObserverEntry,
      ],
      {} as IntersectionObserver,
    );
  }
}

beforeEach(() => {
  observers.length = 0;
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      addEventListener: vi.fn(),
      matches: false,
      removeEventListener: vi.fn(),
    })),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('HomeReveal', () => {
  it('reveals offscreen marked children via IntersectionObserver without GSAP', () => {
    render(
      <HomeReveal>
        <section data-reveal="up">Up section</section>
        <div data-reveal="scale">Scale card</div>
      </HomeReveal>,
    );

    const container = screen.getByTestId('home-reveal');
    const upSection = screen.getByText('Up section');
    const scaleCard = screen.getByText('Scale card');

    expect(container).toContainElement(upSection);
    expect(upSection.style.opacity).toBe('0');
    expect(upSection.style.transform).toBe('translate3d(0px, 32px, 0)');
    expect(scaleCard.style.opacity).toBe('0');
    expect(scaleCard.style.transform).toBe('scale(0.94)');

    act(() => {
      intersect(upSection);
      intersect(scaleCard);
    });

    expect(upSection.style.opacity).toBe('1');
    expect(upSection.style.transform).toBe('none');
    expect(scaleCard.style.opacity).toBe('1');
    expect(scaleCard.style.transform).toBe('none');
  });

  it('gives every reveal its own batched observer trigger', () => {
    for (const animation of HOME_REVEAL_ANIMATIONS) {
      expect(animation.scrollTrigger?.batch).toBe(true);
    }
  });

  it('only marks homepage elements with kinds the reveal table animates', () => {
    const { container } = render(<HomeContent />);
    const marked = container.querySelectorAll('[data-reveal]');
    const animated = new Set(
      HOME_REVEAL_ANIMATIONS.map((animation) => animation.selector),
    );

    expect(marked.length).toBeGreaterThan(0);
    for (const element of marked) {
      expect(animated).toContain(
        `[data-reveal="${element.getAttribute('data-reveal')}"]`,
      );
    }
  });
});
