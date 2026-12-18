import {
  gsapPresets,
  useGsapEntrance,
} from '@hooks/ui/use-gsap-entrance/use-gsap-entrance';
import { act, render, renderHook } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface MockObserverRecord {
  callback: IntersectionObserverCallback;
  disconnected: boolean;
  observed: Set<Element>;
  options?: IntersectionObserverInit;
}

const observerRecords: MockObserverRecord[] = [];

class MockIntersectionObserver implements IntersectionObserver {
  readonly root: Element | Document | null = null;
  readonly rootMargin: string;
  readonly scrollMargin: string = '0px';
  readonly thresholds: readonly number[];
  private readonly record: MockObserverRecord;

  constructor(
    callback: IntersectionObserverCallback,
    options?: IntersectionObserverInit,
  ) {
    this.rootMargin = options?.rootMargin ?? '0px';
    this.thresholds = Array.isArray(options?.threshold)
      ? options.threshold
      : [options?.threshold ?? 0];
    this.record = {
      callback,
      disconnected: false,
      observed: new Set(),
      options,
    };
    observerRecords.push(this.record);
  }

  disconnect(): void {
    this.record.disconnected = true;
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

function triggerIntersection(targets: Element[]): void {
  for (const record of observerRecords) {
    if (record.disconnected) continue;
    const matching = targets.filter((target) => record.observed.has(target));
    if (matching.length === 0) continue;
    const entries = matching.map(
      (target) =>
        ({
          boundingClientRect: target.getBoundingClientRect(),
          intersectionRatio: 1,
          intersectionRect: target.getBoundingClientRect(),
          isIntersecting: true,
          rootBounds: null,
          target,
          time: 0,
        }) as IntersectionObserverEntry,
    );
    record.callback(entries, {} as IntersectionObserver);
  }
}

function stubReducedMotion(matches: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches })),
  );
}

function RevealList({
  animations,
}: {
  animations: Parameters<typeof useGsapEntrance>[0]['animations'];
}) {
  const ref = useGsapEntrance({ animations });
  return createElement(
    'div',
    { ref },
    createElement('p', { className: 'item' }, 'one'),
    createElement('p', { className: 'item' }, 'two'),
  );
}

function MultiGridHost({
  animations,
}: {
  animations: Parameters<typeof useGsapEntrance>[0]['animations'];
}) {
  const ref = useGsapEntrance({ animations });
  return createElement(
    'div',
    { ref },
    createElement(
      'div',
      { className: 'grid-a gsap-grid' },
      createElement('div', { className: 'gsap-card' }, 'a1'),
      createElement('div', { className: 'gsap-card' }, 'a2'),
    ),
    createElement(
      'div',
      { className: 'grid-b gsap-grid' },
      createElement('div', { className: 'gsap-card' }, 'b1'),
    ),
  );
}

beforeEach(() => {
  observerRecords.length = 0;
  vi.stubGlobal('IntersectionObserver', MockIntersectionObserver);
  stubReducedMotion(false);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('useGsapEntrance', () => {
  it('returns a ref object', () => {
    const { result } = renderHook(() => useGsapEntrance({ animations: [] }));
    expect(result.current).toHaveProperty('current');
  });

  it('returns a ref when enabled=false', () => {
    const { result } = renderHook(() =>
      useGsapEntrance({ animations: [], enabled: false }),
    );
    expect(result.current).toHaveProperty('current');
  });

  it('returns a ref with animation config', () => {
    const { result } = renderHook(() =>
      useGsapEntrance({
        animations: [{ from: { opacity: 0, y: 30 }, selector: '.hero' }],
        enabled: true,
      }),
    );
    expect(result.current).toHaveProperty('current');
  });
});

describe('useGsapEntrance IntersectionObserver reveals', () => {
  it('hides offscreen batch elements and transitions them with stagger on intersection', () => {
    const { container } = render(
      createElement(RevealList, {
        animations: [gsapPresets.revealEach('.item')],
      }),
    );

    const items = Array.from(container.querySelectorAll<HTMLElement>('.item'));
    expect(items).toHaveLength(2);
    expect(items[0].style.opacity).toBe('0');
    expect(items[0].style.transform).toBe('translate3d(0px, 32px, 0)');
    expect(observerRecords).toHaveLength(1);
    expect(observerRecords[0].options?.rootMargin).toBe('0px 0px -12% 0px');

    act(() => {
      triggerIntersection(items);
    });

    expect(items[0].style.opacity).toBe('1');
    expect(items[0].style.transform).toBe('none');
    expect(items[1].style.opacity).toBe('1');
    expect(items[1].style.transition).toContain('0.12s');

    items[0].dispatchEvent(new Event('transitionend'));
    expect(items[0].style.opacity).toBe('');
    expect(items[0].style.transform).toBe('');
    expect(items[0].style.willChange).toBe('');
  });

  it('never hides an element the reader can already see', () => {
    const inView = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ bottom: 120, top: 40 } as DOMRect);

    const { container } = render(
      createElement(RevealList, {
        animations: [gsapPresets.revealEach('.item')],
      }),
    );

    const items = Array.from(container.querySelectorAll<HTMLElement>('.item'));
    expect(items[0].style.opacity).toBe('');
    expect(items[1].style.opacity).toBe('');
    expect(observerRecords).toHaveLength(0);
    inView.mockRestore();
  });

  it('disconnects observers and cleans up inline styles on unmount', () => {
    const { container, unmount } = render(
      createElement(RevealList, {
        animations: [gsapPresets.scaleEach('.item')],
      }),
    );

    const item = container.querySelector<HTMLElement>('.item');
    expect(item?.style.transform).toBe('scale(0.94)');
    expect(observerRecords).toHaveLength(1);

    unmount();

    expect(observerRecords[0].disconnected).toBe(true);
  });

  it('reveals only cards belonging to each intersecting shared trigger', () => {
    const { container } = render(
      createElement(MultiGridHost, {
        animations: [gsapPresets.staggerCards('.gsap-card', '.gsap-grid')],
      }),
    );

    const gridA = container.querySelector<HTMLElement>('.grid-a');
    const gridB = container.querySelector<HTMLElement>('.grid-b');
    const cards = Array.from(
      container.querySelectorAll<HTMLElement>('.gsap-card'),
    );
    expect(cards.every((card) => card.style.opacity === '0')).toBe(true);

    act(() => {
      if (gridA) triggerIntersection([gridA]);
    });

    expect(cards[0].style.opacity).toBe('1');
    expect(cards[1].style.opacity).toBe('1');
    expect(cards[2].style.opacity).toBe('0');

    act(() => {
      if (gridB) triggerIntersection([gridB]);
    });

    expect(cards[2].style.opacity).toBe('1');
  });

  it('falls back to observing elements directly when a shared trigger is absent', () => {
    const { container } = render(
      createElement(RevealList, {
        animations: [gsapPresets.staggerCards('.item', '.missing-grid')],
      }),
    );

    const items = Array.from(container.querySelectorAll<HTMLElement>('.item'));
    expect(items[0].style.opacity).toBe('0');

    act(() => {
      triggerIntersection([items[0]]);
    });

    expect(items[0].style.opacity).toBe('1');
    expect(items[1].style.opacity).toBe('0');
  });

  it('never hides painted content on the immediate path', () => {
    const inView = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockReturnValue({ bottom: 120, top: 40 } as DOMRect);

    const { container } = render(
      createElement(RevealList, {
        animations: [gsapPresets.fadeUp('.item')],
      }),
    );

    const items = Array.from(container.querySelectorAll<HTMLElement>('.item'));
    expect(items[0].style.opacity).toBe('');
    expect(items[1].style.opacity).toBe('');
    inView.mockRestore();
  });

  it('reveals offscreen immediate animations on the next frame', () => {
    let scheduledFrame: FrameRequestCallback | null = null;
    vi.stubGlobal(
      'requestAnimationFrame',
      vi.fn((cb: FrameRequestCallback) => {
        scheduledFrame = cb;
        return 1;
      }),
    );

    const { container } = render(
      createElement(RevealList, {
        animations: [gsapPresets.fadeUp('.item')],
      }),
    );

    const items = Array.from(container.querySelectorAll<HTMLElement>('.item'));
    expect(items[0].style.opacity).toBe('0');

    act(() => {
      scheduledFrame?.(16);
    });

    expect(items[0].style.opacity).toBe('1');
    expect(items[1].style.opacity).toBe('1');
  });

  it('leaves content untouched when the reader prefers reduced motion', () => {
    stubReducedMotion(true);

    const { container } = render(
      createElement(RevealList, {
        animations: [gsapPresets.revealEach('.item')],
      }),
    );

    const items = Array.from(container.querySelectorAll<HTMLElement>('.item'));
    expect(items[0].style.opacity).toBe('');
    expect(observerRecords).toHaveLength(0);
  });
});

describe('gsapPresets', () => {
  it('revealEach and scaleEach batch per element', () => {
    expect(gsapPresets.revealEach('.row').scrollTrigger).toEqual({
      batch: true,
      start: 'top 88%',
    });
    expect(gsapPresets.scaleEach('.tile').from).toEqual({
      opacity: 0,
      scale: 0.94,
    });
  });

  it('fadeUp returns animation config with correct selector', () => {
    const anim = gsapPresets.fadeUp('.hero');
    expect(anim.selector).toBe('.hero');
    expect(anim.from.opacity).toBe(0);
    expect(anim.from.y).toBe(30);
  });

  it('staggerCards includes stagger and scrollTrigger', () => {
    const anim = gsapPresets.staggerCards('.card', '.grid');
    expect(anim.stagger).toBeGreaterThan(0);
    expect(anim.scrollTrigger?.trigger).toBe('.grid');
  });

  it('alternateSlide uses function for x', () => {
    const anim = gsapPresets.alternateSlide('.item', '.container');
    expect(typeof anim.from.x).toBe('function');
    if (typeof anim.from.x === 'function') {
      expect(anim.from.x(0)).toBe(-30);
      expect(anim.from.x(1)).toBe(30);
    }
  });

  it('scaleIn returns animation with scale property', () => {
    const anim = gsapPresets.scaleIn('.card');
    expect(anim.from.scale).toBe(0.95);
  });
});
