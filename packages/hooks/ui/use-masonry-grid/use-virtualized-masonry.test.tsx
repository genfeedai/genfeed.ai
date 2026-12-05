import { useVirtualizedMasonry } from '@hooks/ui/use-masonry-grid/use-virtualized-masonry';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
} from '@testing-library/react';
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

class MockIntersectionObserver {
  static instances: MockIntersectionObserver[] = [];
  readonly callback: IntersectionObserverCallback;
  readonly options?: IntersectionObserverInit;
  readonly observed = new Set<Element>();

  constructor(
    callback: IntersectionObserverCallback,
    options?: IntersectionObserverInit,
  ) {
    this.callback = callback;
    this.options = options;
    MockIntersectionObserver.instances.push(this);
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
  pinnedKeys,
  virtualizeThreshold = 24,
}: {
  items: DemoItem[];
  overscanPx?: number;
  pinnedKeys?: ReadonlySet<string>;
  virtualizeThreshold?: number;
}) {
  const {
    containerHeight,
    containerRef,
    getTileMeasureRef,
    isLayoutReady,
    isTransitioning,
    isVirtualized,
    visibleItems,
  } = useVirtualizedMasonry({
    columns: { desktop: 5, mobile: 1, tablet: 3 },
    gap: 8,
    getAspectRatio: (item) => item.aspectRatio,
    getItemId: (item) => item.id,
    items,
    minColumnWidth: 240,
    overscanPx,
    pinnedKeys,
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
          ref={position ? getTileMeasureRef(id) : undefined}
          data-masonry-item={id}
          data-masonry-packed-height={position ? position.height : undefined}
          data-masonry-ratio-key={
            position ? position.aspectRatioKey : undefined
          }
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
  let originalIntersectionObserver: typeof IntersectionObserver;
  let originalClientWidth: PropertyDescriptor | undefined;
  let originalGetBoundingClientRect: typeof HTMLElement.prototype.getBoundingClientRect;

  beforeEach(() => {
    MockResizeObserver.instances = [];
    MockIntersectionObserver.instances = [];
    originalResizeObserver = global.ResizeObserver;
    originalIntersectionObserver = global.IntersectionObserver;
    global.ResizeObserver =
      MockResizeObserver as unknown as typeof ResizeObserver;
    global.IntersectionObserver =
      MockIntersectionObserver as unknown as typeof IntersectionObserver;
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
    global.IntersectionObserver = originalIntersectionObserver;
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
    expect(grid.getAttribute('data-virtualized')).toBe('true');
    // 4 columns at 1200px (gap 8) -> 294px square, 50 rows -> 50 * 294 + 49 * 8 = 15092px
    expect(grid.style.height).toBe('15092px');

    const initialTiles = grid.querySelectorAll('[data-masonry-item]');
    expect(initialTiles.length).toBeGreaterThan(0);
    expect(initialTiles.length).toBeLessThan(32);
    expect(screen.getByTestId('item-tile-0').isConnected).toBe(true);
    expect(screen.queryByTestId('item-tile-100')).toBeNull();

    // Scroll far down: row 25 starts at y = 25 * 302 = 7550px (tile-100..103)
    scrollY = 7550;
    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });

    expect(grid.style.height).toBe('15092px');
    expect(screen.queryByTestId('item-tile-0')).toBeNull();
    expect(screen.getByTestId('item-tile-100').isConnected).toBe(true);
  });

  it('detects and listens to nested inner and outer scrollable ancestor containers', () => {
    let outerScrollTop = 0;
    let innerScrollTop = 0;

    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get() {
        return (this as HTMLElement).dataset?.testid === 'grid' ? 1200 : 0;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function () {
      if (this.dataset?.testid === 'outer-scroll') {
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
      if (this.dataset?.testid === 'inner-scroll') {
        const top = 60 - outerScrollTop;
        return {
          bottom: top + 16_000,
          height: 16_000,
          left: 0,
          right: 1200,
          toJSON: () => ({}),
          top,
          width: 1200,
          x: 0,
          y: top,
        };
      }
      if (this.dataset?.testid === 'grid') {
        const top = 60 - outerScrollTop - innerScrollTop;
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
      <div
        data-testid="outer-scroll"
        style={{ height: 640, overflowY: 'auto' }}
      >
        <div data-testid="inner-scroll" style={{ overflowY: 'auto' }}>
          <VirtualizedHarness items={makeItems(200, '1 / 1')} />
        </div>
      </div>,
    );

    const outerScroll = screen.getByTestId('outer-scroll');
    const innerScroll = screen.getByTestId('inner-scroll');
    expect(screen.getByTestId('item-tile-0').isConnected).toBe(true);
    expect(screen.queryByTestId('item-tile-120')).toBeNull();

    // Scrolling the OUTER scroll container (non-bubbling event) updates visible tiles
    outerScrollTop = 9060;
    act(() => {
      outerScroll.dispatchEvent(new Event('scroll'));
    });

    expect(screen.queryByTestId('item-tile-0')).toBeNull();
    expect(screen.getByTestId('item-tile-120').isConnected).toBe(true);

    // Scrolling the INNER scroll container also updates visible tiles
    outerScrollTop = 0;
    innerScrollTop = 0;
    act(() => {
      innerScroll.dispatchEvent(new Event('scroll'));
    });
    expect(screen.getByTestId('item-tile-0').isConnected).toBe(true);
  });

  it('keeps focused tile and its immediate keyboard neighbors mounted across window boundaries even with overscanPx=0', () => {
    let scrollY = 0;
    mockGridGeometry(() => -scrollY);

    render(
      <VirtualizedHarness items={makeItems(200, '1 / 1')} overscanPx={0} />,
    );

    // At viewport [0, 800] with row stride 302px, rows 0..2 (tiles 0..11) intersect [0, 800].
    // Tile 12 (row 3, y = 906) is outside the viewport.
    expect(screen.getByTestId('item-tile-11').isConnected).toBe(true);
    expect(screen.queryByTestId('item-tile-12')).toBeNull();

    // Focusing the last mounted tile (tile-11) pins tile-12 so Tab stays inside the grid
    fireEvent.focusIn(screen.getByRole('button', { name: 'tile-11' }));
    expect(screen.getByTestId('item-tile-12').isConnected).toBe(true);

    // Scrolling far down while tile-11 stays focused keeps tile-11 pinned until focus leaves
    scrollY = 9000;
    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });
    expect(screen.getByTestId('item-tile-11').isConnected).toBe(true);
    expect(screen.queryByTestId('item-tile-0')).toBeNull();

    // Focusing the first mounted tile at the top of the scrolled window mounts its previous neighbor
    // Row 30 starts at y = 9060 (tile-120..123); tile-119 is row 29 (y = 8758..9052, intersects [9000, 9800]).
    // Scroll to y = 9060 so row 29 bottom (9052) < 9060 -> tile-119 is outside [9060, 9860]!
    scrollY = 9060;
    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });
    fireEvent.focusOut(screen.getByRole('button', { name: 'tile-11' }), {
      relatedTarget: document.body,
    });
    expect(screen.queryByTestId('item-tile-119')).toBeNull();
    expect(screen.getByTestId('item-tile-120').isConnected).toBe(true);

    fireEvent.focusIn(screen.getByRole('button', { name: 'tile-120' }));
    expect(screen.getByTestId('item-tile-119').isConnected).toBe(true);
  });

  it('observes mounted unsized and ratio tiles and repacks taller content without overlap', () => {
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

    const tileObserver = MockResizeObserver.instances.find((instance) =>
      instance.observed.has(screen.getByTestId('item-unsized-0')),
    );
    expect(tileObserver).toBeDefined();

    // Case A: unsized-0 reports actual DOM height of 120px -> column 0 becomes shorter (128 < 308)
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

    // Case B: ratio tile sized-1 renders taller than 300px (e.g. 460px) -> repacks to 460px totalHeight
    const sizedNode = screen.getByTestId('item-sized-1');
    act(() => {
      tileObserver?.callback(
        [
          {
            contentRect: { height: 460, width: 300 },
            target: sizedNode,
          } as unknown as ResizeObserverEntry,
        ],
        tileObserver as unknown as ResizeObserver,
      );
    });
    expect(grid.style.height).toBe('460px');
  });

  it('detaches listeners and observers under React 18 ref(null) semantics without invoking returned cleanup', () => {
    const removeDocListener = vi.spyOn(document, 'removeEventListener');
    const removeWinListener = vi.spyOn(window, 'removeEventListener');

    const { result } = renderHook(() =>
      useVirtualizedMasonry({
        columns: { desktop: 2, mobile: 1, tablet: 2 },
        gap: 8,
        getItemId: (item: DemoItem) => item.id,
        items: [{ id: 'a' }],
        minColumnWidth: 240,
      }),
    );

    const container = document.createElement('div');
    Object.defineProperty(container, 'clientWidth', {
      configurable: true,
      value: 608,
    });
    document.body.appendChild(container);

    const tile = document.createElement('div');
    tile.dataset.masonryItem = 'a';
    container.appendChild(tile);

    act(() => {
      // Ignore returned cleanup function (React 18 behavior)
      result.current.containerRef(container);
      result.current.getTileMeasureRef('a')(tile);
    });

    const containerObserver = MockResizeObserver.instances.find((instance) =>
      instance.observed.has(container),
    );
    const tileObserver = MockResizeObserver.instances.find((instance) =>
      instance.observed.has(tile),
    );
    const intersectionObserver = MockIntersectionObserver.instances.at(-1);

    act(() => {
      // React 18 invokes ref(null) on unmount
      result.current.getTileMeasureRef('a')(null);
      result.current.containerRef(null);
    });

    expect(tileObserver?.unobserve).toHaveBeenCalledWith(tile);
    expect(containerObserver?.disconnect).toHaveBeenCalled();
    expect(intersectionObserver?.disconnect).toHaveBeenCalled();
    expect(removeDocListener).toHaveBeenCalledWith(
      'scroll',
      expect.any(Function),
      { capture: true },
    );
    expect(removeWinListener).toHaveBeenCalledWith(
      'scroll',
      expect.any(Function),
    );

    container.remove();
    removeDocListener.mockRestore();
    removeWinListener.mockRestore();
  });

  it('recreates IntersectionObserver on commit and mounts newly covered tiles when overscanPx increases and the grid moves', () => {
    // Section starts 1000px below viewport top (viewport height = 800px)
    let gridTop = 1000;
    mockGridGeometry(() => gridTop);

    const { rerender } = render(
      <VirtualizedHarness
        items={makeItems(40, '1 / 1')}
        overscanPx={100}
        virtualizeThreshold={0}
      />,
    );

    // 1000 > 800 + 100 -> 0 tiles initially mounted
    expect(screen.queryByTestId('item-tile-0')).toBeNull();
    expect(MockIntersectionObserver.instances.at(-1)?.options?.rootMargin).toBe(
      '100px 0px 100px 0px',
    );

    // Expanding overscanPx to 800 updates the store on commit and mounts tiles at top = 1000 (1000 <= 800 + 800)
    act(() => {
      rerender(
        <VirtualizedHarness
          items={makeItems(40, '1 / 1')}
          overscanPx={800}
          virtualizeThreshold={0}
        />,
      );
    });

    expect(MockIntersectionObserver.instances.at(-1)?.options?.rootMargin).toBe(
      '800px 0px 800px 0px',
    );
    expect(screen.getByTestId('item-tile-0').isConnected).toBe(true);

    // Moving the grid from 1000px to 500px below viewport top keeps mounting additional visible rows
    gridTop = 500;
    act(() => {
      window.dispatchEvent(new Event('scroll'));
    });
    expect(screen.getByTestId('item-tile-4').isConnected).toBe(true);
  });

  it('gracefully falls back to rendering all items when containerWidth is 0 or below virtualizeThreshold', () => {
    // Unmeasured container (clientWidth = 0)
    render(<VirtualizedHarness items={makeItems(40, '1 / 1')} />);

    const grid = screen.getByTestId('grid');
    expect(grid.getAttribute('data-layout-ready')).toBe('false');
    expect(grid.getAttribute('data-virtualized')).toBe('false');
    expect(grid.querySelectorAll('[data-masonry-item]')).toHaveLength(40);
  });

  it('smoothly interpolates stable-column drawer transitions, avoids cross-column overlap, and keeps rendering when shrinking toward zero', () => {
    class FakeKeyframeEffect {
      constructor(
        readonly target: HTMLElement,
        private readonly settledValue: string,
      ) {}

      getKeyframes() {
        return [{ marginRight: '0px' }, { marginRight: this.settledValue }];
      }
    }

    let currentWidth = 720;
    let currentMargin = '0px';
    let targetMargin = '200px';
    let isAnimating = false;

    vi.stubGlobal('KeyframeEffect', FakeKeyframeEffect);
    const getAnimations = vi.fn<() => Animation[]>(() => {
      if (!isAnimating) {
        return [];
      }
      const wrapper = screen.getByTestId('transition-wrapper');
      return [
        {
          effect: new FakeKeyframeEffect(wrapper, targetMargin),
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

    // 1. Stable 2-col -> 2-col sweep (720 -> 520, currently at 620) interpolates smoothly
    isAnimating = true;
    currentMargin = '100px';
    targetMargin = '200px';
    wrapper.style.marginRight = currentMargin;
    currentWidth = 620;
    act(() => {
      containerObserver?.callback(
        [{ target: grid } as unknown as ResizeObserverEntry],
        containerObserver as unknown as ResizeObserver,
      );
    });
    expect(grid.getAttribute('data-transitioning')).toBe('true');

    // Finish sweep at settled width 520 (2 cols, gap 8 -> 256px square tiles)
    isAnimating = false;
    currentWidth = 520;
    act(() => {
      containerObserver?.callback(
        [{ target: grid } as unknown as ResizeObserverEntry],
        containerObserver as unknown as ResizeObserver,
      );
    });
    expect(grid.getAttribute('data-transitioning')).toBe('false');
    expect(grid.style.height).toBe('256px');

    // 2. Column-changing sweep (520 [2 cols] -> 300 [1 col], currently at 420) packs directly without overlap
    isAnimating = true;
    currentMargin = '300px';
    targetMargin = '420px';
    wrapper.style.marginRight = currentMargin;
    currentWidth = 420;
    act(() => {
      containerObserver?.callback(
        [{ target: grid } as unknown as ResizeObserverEntry],
        containerObserver as unknown as ResizeObserver,
      );
    });
    expect(grid.getAttribute('data-transitioning')).toBe('false');
    expect(screen.getByTestId('item-a').isConnected).toBe(true);
    expect(screen.getByTestId('item-b').isConnected).toBe(true);

    // 3. Shrinking toward settledWidth = 0 while currentWidth is still 420 keeps rendering tiles
    currentMargin = '300px';
    targetMargin = '720px';
    wrapper.style.marginRight = currentMargin;
    currentWidth = 420;
    act(() => {
      containerObserver?.callback(
        [{ target: grid } as unknown as ResizeObserverEntry],
        containerObserver as unknown as ResizeObserver,
      );
    });
    expect(grid.getAttribute('data-transitioning')).toBe('false');
    expect(grid.querySelectorAll('[data-masonry-item]')).toHaveLength(2);

    Reflect.deleteProperty(document, 'getAnimations');
  });
});
