import { gsapPresets } from '@hooks/ui/use-gsap-entrance';
import { act, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type UseMarketingEntranceOptions,
  useMarketingEntrance,
} from './use-marketing-entrance';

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

function MarketingPageHost(options: UseMarketingEntranceOptions) {
  const ref = useMarketingEntrance(options);
  return createElement(
    'div',
    { ref },
    createElement('div', { className: 'gsap-hero' }, 'Hero'),
    createElement(
      'div',
      { className: 'gsap-grid' },
      createElement('div', { className: 'gsap-card' }, 'Card 1'),
      createElement('div', { className: 'gsap-card' }, 'Card 2'),
    ),
    createElement('section', { className: 'gsap-section' }, 'Section'),
    createElement('div', { className: 'custom-reveal' }, 'Extra'),
  );
}

beforeEach(() => {
  observers.length = 0;
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false })),
  );
  vi.stubGlobal(
    'requestAnimationFrame',
    vi.fn(() => 1),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('useMarketingEntrance', () => {
  it('applies the default hero, cards, and sections scroll reveals', () => {
    const { container } = render(createElement(MarketingPageHost, {}));

    const hero = container.querySelector<HTMLElement>('.gsap-hero');
    const grid = container.querySelector<HTMLElement>('.gsap-grid');
    const cards = Array.from(
      container.querySelectorAll<HTMLElement>('.gsap-card'),
    );
    const section = container.querySelector<HTMLElement>('.gsap-section');

    expect(hero?.style.opacity).toBe('0');
    expect(cards.every((card) => card.style.opacity === '0')).toBe(true);
    expect(section?.style.opacity).toBe('0');

    act(() => {
      if (grid) intersect(grid);
      if (section) intersect(section);
    });

    expect(cards.every((card) => card.style.opacity === '1')).toBe(true);
    expect(section?.style.opacity).toBe('1');
  });

  it('skips toggled-off presets while animating enabled ones', () => {
    const { container } = render(
      createElement(MarketingPageHost, { cards: false, sections: false }),
    );

    expect(
      container.querySelector<HTMLElement>('.gsap-hero')?.style.opacity,
    ).toBe('0');
    expect(
      container.querySelector<HTMLElement>('.gsap-card')?.style.opacity,
    ).toBe('');
    expect(
      container.querySelector<HTMLElement>('.gsap-section')?.style.opacity,
    ).toBe('');
  });

  it('appends extra scroll animations and respects enabled=false', () => {
    const extra = [gsapPresets.revealEach('.custom-reveal')];

    const { container: activeContainer } = render(
      createElement(MarketingPageHost, { extra, hero: false }),
    );
    expect(
      activeContainer.querySelector<HTMLElement>('.gsap-hero')?.style.opacity,
    ).toBe('');
    expect(
      activeContainer.querySelector<HTMLElement>('.custom-reveal')?.style
        .opacity,
    ).toBe('0');

    const { container: disabledContainer } = render(
      createElement(MarketingPageHost, { enabled: false, extra }),
    );
    expect(
      disabledContainer.querySelector<HTMLElement>('.custom-reveal')?.style
        .opacity,
    ).toBe('');
  });
});
