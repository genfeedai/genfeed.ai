import { useVirtualizedMasonry } from '@hooks/ui/use-masonry-grid/use-virtualized-masonry';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface DemoItem {
  aspectRatio?: string;
  id: string;
}

class MockResizeObserver {
  static instances: MockResizeObserver[] = [];
  readonly callback: ResizeObserverCallback;
  readonly observed = new Set<Element>();

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    MockResizeObserver.instances.push(this);
  }

  observe = vi.fn((target: Element) => {
    this.observed.add(target);
  });

  unobserve = vi.fn((target: Element) => {
    this.observed.delete(target);
  });

  disconnect = vi.fn(() => {
    this.observed.clear();
  });
}

function makeItems(count: number, aspectRatio?: string): DemoItem[] {
  return Array.from({ length: count }, (_, index) => ({
    aspectRatio,
    id: `tile-${index}`,
  }));
}

function VirtualizedHarness({
  items,
  overscanPx = 400,
  virtualizeThreshold = 24,
}: {
  items: DemoItem[];
  overscanPx?: number;
  virtualizeThreshold?: number;
}) {
  const {
    containerHeight,
    containerRef,
    isLayoutReady,
    isTransitioning,
    isVirtualized,
    tileMeasureRef,
    visibleItems,
  } = useVirtualizedMasonry({
    columns: { desktop: 5, mobile: 1, tablet: 3 },
    gap: 8,
    getAspectRatio: (item) => item.aspectRatio,
    getItemId: (item) => item.id,
    items,
    minColumnWidth: 240,
    overscanPx,
    virtualizeThreshold,
  });

  return (
    <div
      ref={containerRef}
      data-layout-ready={String(isLayoutReady)}
      data-testid="grid"
      data-transitioning={String(isTransitioning)}
      data-virtualized={String(isVirtualized)}
      style={{ height: isLayoutReady ? containerHeight : undefined }}
    >
      {visibleItems.map(({ id, position }) => (
        <div
          key={id}
          ref={position?.needsMeasurement ? tileMeasureRef : undefined}
          data-masonry-item={id}
          data-testid={`item-${id}`}
          style={
            position
              ? {
                  transform: `translate3d(${position.x}px, ${position.y}px, 0)`,
                  width: position.width,
                }
              : undefined
          }
        >
          <button type="button">{id}</button>
        </div>
      ))}
    </div>
  );
}

describe('useVirtualizedMasonry', () => {
  let originalResizeObserver: typeof ResizeObserver;
  let originalClientWidth: PropertyDescriptor | undefined;
  let originalGetBoundingClientRect: typeof HTMLElement.prototype.getBoundingClientRect;

  beforeEach(() => {
    MockResizeObserver.instances = [];
    originalResizeObserver = global.ResizeObserver;
    global.ResizeObserver =
      MockResizeObserver as unknown as typeof ResizeObserver;
    originalClientWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientWidth',
    );
    originalGetBoundingClientRect = HTMLElement.prototype.getBoundingClientRect;

    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 1200,
      writable: true,
    });
    Object.defineProperty(window, 'innerHeight', {
      configurable: true,
      value: 800,
      writable: true,
    });
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      cb(0);
      return 1;
    });
    vi.stubGlobal('cancelAnimationFrame', vi.fn());
  });

  afterEach(() => {
    global.ResizeObserver = originalResizeObserver;
    if (originalClientWidth) {
      Object.defineProperty(
        HTMLElement.prototype,
        'clientWidth',
        originalClientWidth,
      );
    } else {
      Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
    }
    HTMLElement.prototype.getBoundingClientRect = originalGetBoundingClientRect;
    vi.unstubAllGlobals();
  });

  function mockGridGeometry(getTop: () => number, width = 1200) {
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return (this as HTMLElement).dataset?.testid === 'grid' ? width : 0;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.dataset?.testid === 'grid') {
        const top = getTop();
        return {
          bottom: top + 16_000,
          height: 16_000,
          left: 0,
          right: width,
          toJSON: () => ({}),
          top,
          width,
          x: 0,
          y: top,
        };
      }
      return {
        bottom: 0,
        height: 0,
        left: 0,
        right: 0,
        toJSON: () => ({}),
        top: 0,
        width: 0,
        x: 0,
        y: 0,
      };
    };
  }

  it('mounts only visible plus overscan tiles for 200 items, preserves exact height, and updates on window scroll', () => {
    let scrollY = 0;
    mockGridGeometry(() => -scrollY);

    render(<VirtualizedHarness items={makeItems(200, '1 / 1')} />);

    const grid = screen.getByTestId('grid');
    expect(grid).toHaveAttribute('data-virtualized', 'true');
    // 4 columns at 1200px (gap 8) -> 294px square, 50 rows -> 50 * 294 + 49 * 8 = 15092px
    expect(grid.style.height).toBe('15092px');

    const initialTiles = grid.querySelectorAll('[data-masonry-item]');
    expect(initialTiles.length).toBeGreaterThan(0);
    expect(initialTiles.length).toBeLessThan(32);
    expect(screen.getByTestId('item-tile-0')).toBeInTheDocument();
    expect(screen.queryByTestId('item-tile-100')).not.toBeInTheDocument();

    // Scroll far down: row 25 starts at y = 25 * 302 = 7550px (tile-100..103)
    scrollY = 7550;
    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });

    expect(grid.style.height).toBe('15092px');
    expect(screen.queryByTestId('item-tile-0')).not.toBeInTheDocument();
    expect(screen.getByTestId('item-tile-100')).toBeInTheDocument();
  });

  it('detects and listens to a scrollable ancestor container', () => {
    let scrollTop = 0;
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return (this as HTMLElement).dataset?.testid === 'grid' ? 1200 : 0;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.dataset?.testid === 'scroll-host') {
        return {
          bottom: 700,
          height: 640,
          left: 0,
          right: 1200,
          toJSON: () => ({}),
          top: 60,
          width: 1200,
          x: 0,
          y: 60,
        };
      }
      if (this.dataset?.testid === 'grid') {
        const top = 60 - scrollTop;
        return {
          bottom: top + 15_092,
          height: 15_092,
          left: 0,
          right: 1200,
          toJSON: () => ({}),
          top,
          width: 1200,
          x: 0,
          y: top,
        };
      }
      return {
        bottom: 0,
        height: 0,
        left: 0,
        right: 0,
        toJSON: () => ({}),
        top: 0,
        width: 0,
        x: 0,
        y: 0,
      };
    };

    render(
      <div data-testid="scroll-host" style={{ height: 640, overflowY: 'auto' }}>
        <VirtualizedHarness items={makeItems(200, '1 / 1')} />
      </div>,
    );

    const scrollHost = screen.getByTestId('scroll-host');
    expect(screen.getByTestId('item-tile-0')).toBeInTheDocument();
    expect(screen.queryByTestId('item-tile-120')).not.toBeInTheDocument();

    // Row 30 starts at y = 30 * 302 = 9060px (tile-120)
    scrollTop = 9060;
    act(() => {
      scrollHost.dispatchEvent(new Event('scroll'));
    });

    expect(screen.queryByTestId('item-tile-0')).not.toBeInTheDocument();
    expect(screen.getByTestId('item-tile-120')).toBeInTheDocument();
  });

  it('keeps a focused tile mounted when scrolled out of view until focus leaves', () => {
    let scrollY = 0;
    mockGridGeometry(() => -scrollY);

    render(<VirtualizedHarness items={makeItems(200, '1 / 1')} />);

    const firstButton = screen.getByRole('button', { name: 'tile-0' });
    fireEvent.focusIn(firstButton);

    scrollY = 9000;
    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });

    // Focused tile-0 stays pinned while sibling tile-1 unmounted
    expect(screen.getByTestId('item-tile-0')).toBeInTheDocument();
    expect(screen.queryByTestId('item-tile-1')).not.toBeInTheDocument();

    fireEvent.focusOut(firstButton, { relatedTarget: document.body });
    expect(screen.queryByTestId('item-tile-0')).not.toBeInTheDocument();
  });

  it('observes only mounted unsized tiles and repacks when measured height changes', () => {
    mockGridGeometry(() => 0, 608);

    // 2 columns at 608px (gap 8) -> itemWidth = 300px
    const items: DemoItem[] = [
      { id: 'unsized-0' },
      { aspectRatio: '1 / 1', id: 'sized-1' },
      { aspectRatio: '1 / 1', id: 'sized-2' },
    ];

    render(
      <VirtualizedHarness
        items={items}
        overscanPx={400}
        virtualizeThreshold={0}
      />,
    );

    const grid = screen.getByTestId('grid');
    // Unsized-0 starts with 4/5 estimate (375px), sized-1 = 300px -> sized-2 packs under sized-1 at y = 308
    expect(screen.getByTestId('item-sized-2').style.transform).toBe(
      'translate3d(308px, 308px, 0)',
    );

    // Only unsized-0 is registered with the tile ResizeObserver
    const tileObserver = MockResizeObserver.instances.find((instance) =>
      instance.observed.has(screen.getByTestId('item-unsized-0')),
    );
    expect(tileObserver).toBeDefined();
    expect(tileObserver?.observed.has(screen.getByTestId('item-sized-1'))).toBe(
      false,
    );

    // Report actual DOM height of 120px for unsized-0 -> now column 0 is shorter (128 < 308)!
    const unsizedNode = screen.getByTestId('item-unsized-0');
    act(() => {
      tileObserver?.callback(
        [
          {
            contentRect: { height: 120, width: 300 },
            target: unsizedNode,
          } as unknown as ResizeObserverEntry,
        ],
        tileObserver as unknown as ResizeObserver,
      );
    });

    expect(screen.getByTestId('item-sized-2').style.transform).toBe(
      'translate3d(0px, 128px, 0)',
    );
    expect(grid.style.height).toBe('428px');
  });

  it('gracefully falls back to rendering all items when containerWidth is 0 or below virtualizeThreshold', () => {
    // Unmeasured container (clientWidth = 0)
    render(<VirtualizedHarness items={makeItems(40, '1 / 1')} />);

    const grid = screen.getByTestId('grid');
    expect(grid).toHaveAttribute('data-layout-ready', 'false');
    expect(grid).toHaveAttribute('data-virtualized', 'false');
    expect(grid.querySelectorAll('[data-masonry-item]')).toHaveLength(40);
  });

  it('smoothly interpolates tile layout during a CSS drawer width transition and settles cleanly', () => {
    class FakeKeyframeEffect {
      constructor(
        readonly target: HTMLElement,
        private readonly settledValue: string,
      ) {}

      getKeyframes() {
        return [{ marginRight: '0px' }, { marginRight: this.settledValue }];
      }
    }

    let currentWidth = 1008;
    let currentMargin = '0px';
    let isAnimating = false;

    vi.stubGlobal('KeyframeEffect', FakeKeyframeEffect);
    const getAnimations = vi.fn<() => Animation[]>(() => {
      if (!isAnimating) {
        return [];
      }
      const wrapper = screen.getByTestId('transition-wrapper');
      return [
        {
          effect: new FakeKeyframeEffect(wrapper, '400px'),
          transitionProperty: 'margin-right',
        } as unknown as Animation,
      ];
    });
    Object.defineProperty(document, 'getAnimations', {
      configurable: true,
      value: getAnimations,
    });

    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return (this as HTMLElement).dataset?.testid === 'grid'
          ? currentWidth
          : 0;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.dataset?.testid === 'grid') {
        return {
          bottom: 1000,
          height: 1000,
          left: 0,
          right: currentWidth,
          toJSON: () => ({}),
          top: 0,
          width: currentWidth,
          x: 0,
          y: 0,
        };
      }
      return {
        bottom: 0,
        height: 0,
        left: 0,
        right: 0,
        toJSON: () => ({}),
        top: 0,
        width: 0,
        x: 0,
        y: 0,
      };
    };

    const items: DemoItem[] = [
      { aspectRatio: '1 / 1', id: 'a' },
      { aspectRatio: '1 / 1', id: 'b' },
    ];

    render(
      <div
        data-testid="transition-wrapper"
        style={{ marginRight: currentMargin }}
      >
        <VirtualizedHarness items={items} virtualizeThreshold={0} />
      </div>,
    );

    const grid = screen.getByTestId('grid');
    const wrapper = screen.getByTestId('transition-wrapper');
    const containerObserver = MockResizeObserver.instances.find((instance) =>
      instance.observed.has(grid),
    );
    expect(containerObserver).toBeDefined();

    // Start drawer opening halfway (1008 -> 608, currently at 808)
    isAnimating = true;
    currentMargin = '200px';
    wrapper.style.marginRight = currentMargin;
    currentWidth = 808;
    act(() => {
      containerObserver?.callback(
        [{ target: grid } as unknown as ResizeObserverEntry],
        containerObserver as unknown as ResizeObserver,
      );
    });

    expect(grid).toHaveAttribute('data-transitioning', 'true');

    // Finish drawer opening at settled width 608
    isAnimating = false;
    currentWidth = 608;
    act(() => {
      containerObserver?.callback(
        [{ target: grid } as unknown as ResizeObserverEntry],
        containerObserver as unknown as ResizeObserver,
      );
    });

    expect(grid).toHaveAttribute('data-transitioning', 'false');
    // At 608px (2 columns, gap 8), each 1:1 tile is 300px tall
    expect(grid.style.height).toBe('300px');

    Reflect.deleteProperty(document, 'getAnimations');
  });
});
