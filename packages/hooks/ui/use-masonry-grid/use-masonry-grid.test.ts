import type { IMasonryGridOptions } from '@genfeedai/contracts/interfaces/components/masonry-grid.interface';
import { useMasonryGrid } from '@hooks/ui/use-masonry-grid/use-masonry-grid';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

class MockResizeObserver {
  static instances: MockResizeObserver[] = [];
  readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
    MockResizeObserver.instances.push(this);
  }
  observe = vi.fn();
  disconnect = vi.fn();
  unobserve = vi.fn();
}

global.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

describe('useMasonryGrid', () => {
  const mockItems = [
    { id: '1', name: 'Item 1' },
    { id: '2', name: 'Item 2' },
    { id: '3', name: 'Item 3' },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    MockResizeObserver.instances = [];
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('Initial State', () => {
    it('returns initial state correctly', () => {
      const { result } = renderHook(() => useMasonryGrid(mockItems));

      expect(result.current.containerRef).toBeDefined();
      expect(result.current.containerHeight).toBe(0);
      expect(result.current.isLayoutReady).toBe(false);
      expect(result.current.recalculateLayout).toBeDefined();
    });

    it('uses default options when none provided', () => {
      const { result } = renderHook(() => useMasonryGrid(mockItems));
      expect(result.current.containerRef.current).toBe(null);
    });

    it('handles empty items array', () => {
      const { result } = renderHook(() => useMasonryGrid([]));
      expect(result.current.containerHeight).toBe(0);
      expect(result.current.isLayoutReady).toBe(false);
    });
  });

  describe('Options', () => {
    it('accepts custom column settings', () => {
      const options = {
        columns: { desktop: 5, mobile: 2, tablet: 3 },
        gap: 20,
      };

      const { result } = renderHook(() => useMasonryGrid(mockItems, options));
      expect(result.current).toBeDefined();
    });

    it('accepts custom gap setting', () => {
      const options = {
        columns: { desktop: 4, mobile: 1, tablet: 2 },
        gap: 24,
      };

      const { result } = renderHook(() => useMasonryGrid(mockItems, options));
      expect(result.current).toBeDefined();
    });

    it('uses default gap when not specified', () => {
      const options = {
        columns: { desktop: 4, mobile: 1, tablet: 2 },
      };

      const { result } = renderHook(() => useMasonryGrid(mockItems, options));
      expect(result.current).toBeDefined();
    });
  });

  describe('Items Change', () => {
    it('handles items being added', () => {
      const { result, rerender } = renderHook(
        ({ items }) => useMasonryGrid(items),
        { initialProps: { items: mockItems } },
      );

      const newItems = [...mockItems, { id: '4', name: 'Item 4' }];
      rerender({ items: newItems });

      expect(result.current).toBeDefined();
    });

    it('handles items being removed', () => {
      const { result, rerender } = renderHook(
        ({ items }) => useMasonryGrid(items),
        { initialProps: { items: mockItems } },
      );

      const fewerItems = [mockItems[0]];
      rerender({ items: fewerItems });

      expect(result.current).toBeDefined();
    });

    it('handles items being reordered', () => {
      const { result, rerender } = renderHook(
        ({ items }) => useMasonryGrid(items),
        { initialProps: { items: mockItems } },
      );

      const reorderedItems = [mockItems[2], mockItems[0], mockItems[1]];
      rerender({ items: reorderedItems });

      expect(result.current).toBeDefined();
    });
  });

  describe('recalculateLayout', () => {
    it('provides a recalculateLayout function', () => {
      const { result } = renderHook(() => useMasonryGrid(mockItems));
      expect(typeof result.current.recalculateLayout).toBe('function');
    });

    it('can call recalculateLayout without error', () => {
      const { result } = renderHook(() => useMasonryGrid(mockItems));

      act(() => {
        vi.runAllTimers();
      });

      expect(() => {
        act(() => {
          result.current.recalculateLayout();
        });
      }).not.toThrow();
    });
  });

  describe('isClient State', () => {
    // Skip: jsdom environment sets isClient to true immediately
    it.skip('starts with isClient as false', () => {
      const { result } = renderHook(() => useMasonryGrid(mockItems));
      // Initially isClient is false until useEffect runs
      expect(result.current.isClient).toBe(false);
    });

    it('sets isClient to true after hydration', () => {
      const { result } = renderHook(() => useMasonryGrid(mockItems));

      // Run useEffect
      act(() => {
        vi.runAllTimers();
      });

      expect(result.current.isClient).toBe(true);
    });
  });

  describe('Layout Signature', () => {
    it('handles items without id property', () => {
      const itemsWithoutId: Array<{ id?: string; name: string }> = [
        { name: 'Item 1' },
        { name: 'Item 2' },
      ];

      const { result } = renderHook(() => useMasonryGrid(itemsWithoutId));
      expect(result.current).toBeDefined();
    });

    it('handles mixed items with and without id', () => {
      const mixedItems = [
        { id: '1', name: 'Item 1' },
        { name: 'Item 2' },
        { id: '3', name: 'Item 3' },
      ];

      const { result } = renderHook(() => useMasonryGrid(mixedItems));
      expect(result.current).toBeDefined();
    });
  });

  describe('Cleanup', () => {
    it('cleans up on unmount', () => {
      const { unmount } = renderHook(() => useMasonryGrid(mockItems));

      expect(() => {
        unmount();
      }).not.toThrow();
    });

    it('cleans up resize observer on unmount', () => {
      const { unmount } = renderHook(() => useMasonryGrid(mockItems));

      act(() => {
        vi.runAllTimers();
      });

      expect(() => {
        unmount();
      }).not.toThrow();
    });
  });

  describe('Column Settings Fallback', () => {
    it('falls back to mobile columns for tablet if not specified', () => {
      const options = {
        columns: { mobile: 2 },
        gap: 16,
      };

      const { result } = renderHook(() => useMasonryGrid(mockItems, options));
      expect(result.current).toBeDefined();
    });

    it('falls back to tablet columns for desktop if not specified', () => {
      const options = {
        columns: { mobile: 1, tablet: 3 },
        gap: 16,
      };

      const { result } = renderHook(() => useMasonryGrid(mockItems, options));
      expect(result.current).toBeDefined();
    });
  });

  describe('Layout calculation with a real container', () => {
    function createContainer(itemHeights: number[]): HTMLDivElement {
      const container = document.createElement('div');
      Object.defineProperty(container, 'clientWidth', {
        configurable: true,
        value: 1000,
      });

      for (const height of itemHeights) {
        const item = document.createElement('div');
        item.className = 'masonry-item';
        Object.defineProperty(item, 'scrollHeight', {
          configurable: true,
          value: height,
        });
        Object.defineProperty(item, 'offsetHeight', {
          configurable: true,
          value: height,
        });
        container.appendChild(item);
      }

      document.body.appendChild(container);
      return container;
    }

    beforeEach(() => {
      vi.stubGlobal(
        'requestAnimationFrame',
        (callback: FrameRequestCallback) => {
          callback(0);
          return 1;
        },
      );
      vi.stubGlobal('cancelAnimationFrame', () => undefined);
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      document.body.innerHTML = '';
    });

    function tileOffset(tile: HTMLElement): { x: number; y: number } {
      const match = /translate3d\((-?[\d.]+)px, (-?[\d.]+)px/.exec(
        tile.style.transform,
      );
      return {
        x: match ? Number(match[1]) : Number.NaN,
        y: match ? Number(match[2]) : Number.NaN,
      };
    }

    function mountObservedContainer(
      itemHeights: number[],
      options: IMasonryGridOptions,
    ) {
      const container = createContainer(itemHeights);
      const initialItems: { id: string }[] = [];
      const layout = renderHook(
        ({ items }: { items: { id: string }[] }) =>
          useMasonryGrid(items, options),
        { initialProps: { items: initialItems } },
      );
      act(() => {
        layout.result.current.containerRef.current = container;
        layout.rerender({
          items: itemHeights.map((_, index) => ({ id: String(index) })),
        });
      });
      act(() => {
        vi.runAllTimers();
      });
      return { container, ...layout };
    }

    function reportResize() {
      const observer = MockResizeObserver.instances.at(-1);
      expect(observer).toBeDefined();
      act(() => {
        observer?.callback([], observer as unknown as ResizeObserver);
        vi.runAllTimers();
      });
    }

    it('widens a tile to two columns when its media turns out to be landscape', async () => {
      const { container } = mountObservedContainer([200, 200, 200, 200], {
        columns: { desktop: 4, mobile: 1, tablet: 3 },
        gap: 8,
        minColumnWidth: 240,
      });
      const [first] = Array.from(container.children) as HTMLElement[];
      expect(first.style.width).toBe('244px');

      await act(async () => {
        const media = document.createElement('span');
        media.dataset.masonrySpan = '1';
        first.appendChild(media);
        media.dataset.masonrySpan = '2';
        await Promise.resolve();
        vi.runAllTimers();
      });

      expect(first.style.width).toBe('496px');
    });

    it('packs mixed native heights into the next shortest column without row gaps', () => {
      const { container, result } = mountObservedContainer(
        [400, 100, 200, 150, 80, 90],
        {
          columns: { desktop: 5, mobile: 1, tablet: 3 },
          gap: 8,
          minColumnWidth: 240,
        },
      );
      const tiles = Array.from(container.children) as HTMLElement[];
      expect(tiles.map((tile) => tileOffset(tile).y)).toEqual([
        0, 0, 0, 0, 108, 158,
      ]);
      expect(tileOffset(tiles[4]).x).toBe(252);
      expect(tileOffset(tiles[5]).x).toBe(756);
      expect(
        tileOffset(tiles[3]).x + Number.parseFloat(tiles[3].style.width),
      ).toBe(1000);
      expect(result.current.containerHeight).toBe(400);
    });

    it('resizes columns from the panel without changing the viewport width', () => {
      const { container } = mountObservedContainer([100, 200, 100, 100], {
        columns: { desktop: 5, mobile: 1, tablet: 3 },
        gap: 8,
        minColumnWidth: 240,
      });
      const viewportWidth = window.innerWidth;
      Object.defineProperty(container, 'clientWidth', {
        configurable: true,
        value: 620,
      });
      reportResize();

      const tiles = Array.from(container.children) as HTMLElement[];
      expect(window.innerWidth).toBe(viewportWidth);
      expect(tiles[0].style.width).toBe('306px');
      expect(tileOffset(tiles[1]).x).toBe(314);
      expect(tileOffset(tiles[2]).y).toBe(108);
    });

    it('measures every tile at its target width, with no easing left running', () => {
      const { container } = mountObservedContainer([100, 200, 100, 100], {
        columns: { desktop: 5, mobile: 1, tablet: 3 },
        gap: 8,
        minColumnWidth: 240,
      });
      // A slide from an earlier repack can still be running on the tiles.
      const tiles = Array.from(container.children) as HTMLElement[];
      for (const tile of tiles) {
        tile.style.transition = 'transform 0.3s ease';
      }
      const seenAtMeasure: string[] = [];
      for (const tile of tiles) {
        Object.defineProperty(tile, 'offsetHeight', {
          configurable: true,
          get: () => {
            seenAtMeasure.push(`${tile.style.transition}|${tile.style.width}`);
            return 100;
          },
        });
        tile.getBoundingClientRect = () => ({ height: 0 }) as DOMRect;
      }
      Object.defineProperty(container, 'clientWidth', {
        configurable: true,
        value: 620,
      });
      reportResize();

      expect(seenAtMeasure).toHaveLength(tiles.length);
      for (const seen of seenAtMeasure) {
        expect(seen).toBe('none|306px');
      }
    });

    it('eases a moved tile by transform only, never its width or offsets', () => {
      const { container } = mountObservedContainer([100, 200, 100], {
        columns: { desktop: 2, mobile: 1, tablet: 2 },
        gap: 8,
        minColumnWidth: 240,
      });
      const [first, , moved] = Array.from(container.children) as HTMLElement[];
      Object.defineProperty(first, 'offsetHeight', {
        configurable: true,
        value: 300,
      });
      reportResize();

      expect(tileOffset(moved)).toEqual({ x: 504, y: 208 });
      expect(moved.style.transition).toBe(
        'transform 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
      );
      expect(moved.style.left).toBe('0px');
      expect(moved.style.top).toBe('0px');
    });

    it('re-packs on the next frame while the container itself resizes', () => {
      const { container } = mountObservedContainer([100, 200, 100, 100], {
        columns: { desktop: 5, mobile: 1, tablet: 3 },
        gap: 8,
        minColumnWidth: 240,
      });
      const observer = MockResizeObserver.instances.at(-1);
      Object.defineProperty(container, 'clientWidth', {
        configurable: true,
        value: 620,
      });

      // No timers advance: a debounced pass would not have run yet.
      act(() => {
        observer?.callback(
          [{ target: container } as unknown as ResizeObserverEntry],
          observer as unknown as ResizeObserver,
        );
      });

      const tiles = Array.from(container.children) as HTMLElement[];
      expect(tiles[0].style.width).toBe('306px');
      expect(tileOffset(tiles[1]).x).toBe(314);
      // Live tracking never eases, so tiles cannot lag behind the panel.
      expect(tiles[0].style.transition).toBe('none');
    });

    describe('while a drawer eases the container between two layouts', () => {
      // The drawer is the body's right margin: 360px of it leaves the grid
      // 640px wide (2 columns), none leaves it 1000px wide (4 columns).
      class FakeKeyframeEffect {
        constructor(
          readonly target: HTMLElement,
          private readonly settledMargin: string,
        ) {}

        getKeyframes() {
          return [
            { marginRight: '360px' },
            { marginRight: this.settledMargin },
          ];
        }
      }

      function mountOpenDrawerGrid() {
        document.body.style.marginRight = '360px';
        const mounted = mountObservedContainer([100, 100, 100, 100], {
          columns: { desktop: 5, mobile: 1, tablet: 3 },
          gap: 8,
          minColumnWidth: 240,
        });
        setContainerWidth(mounted.container, 640);
        reportResize();
        return mounted;
      }

      function setContainerWidth(container: HTMLElement, width: number) {
        Object.defineProperty(container, 'clientWidth', {
          configurable: true,
          value: width,
        });
      }

      function slideTo(container: HTMLElement, width: number) {
        const observer = MockResizeObserver.instances.at(-1);
        setContainerWidth(container, width);
        document.body.style.marginRight = `${1000 - width}px`;
        act(() => {
          observer?.callback(
            [{ target: container } as unknown as ResizeObserverEntry],
            observer as unknown as ResizeObserver,
          );
        });
      }

      const getAnimations = vi.fn<() => Animation[]>();

      beforeEach(() => {
        vi.stubGlobal('KeyframeEffect', FakeKeyframeEffect);
        getAnimations.mockReturnValue([
          {
            effect: new FakeKeyframeEffect(document.body, '0px'),
            transitionProperty: 'margin-right',
          } as unknown as Animation,
        ]);
        // jsdom has no Web Animations API to spy on.
        Object.defineProperty(document, 'getAnimations', {
          configurable: true,
          value: getAnimations,
        });
      });

      afterEach(() => {
        document.body.style.marginRight = '';
        Reflect.deleteProperty(document, 'getAnimations');
      });

      it('moves and resizes every tile in step with the slide', () => {
        const { container } = mountOpenDrawerGrid();
        const tiles = Array.from(container.children) as HTMLElement[];
        expect(tiles[0].style.width).toBe('316px');
        expect(tileOffset(tiles[3])).toEqual({ x: 324, y: 108 });

        slideTo(container, 820);

        expect(tiles[0].style.width).toBe('280px');
        expect(tileOffset(tiles[3])).toEqual({ x: 540, y: 54 });
        expect(tiles[3].style.transition).toBe('none');
      });

      it('lands on the layout for the settled width and reserves its height', () => {
        const { container, result } = mountOpenDrawerGrid();
        const tiles = Array.from(container.children) as HTMLElement[];

        slideTo(container, 820);
        slideTo(container, 1000);

        expect(tiles[0].style.width).toBe('244px');
        expect(tileOffset(tiles[3])).toEqual({ x: 756, y: 0 });
        expect(result.current.containerHeight).toBe(100);
        expect(container.style.height).toBe('100px');
      });

      it('repacks normally when the slide stops before it reaches its end', () => {
        const { container } = mountOpenDrawerGrid();
        const tiles = Array.from(container.children) as HTMLElement[];

        slideTo(container, 820);
        getAnimations.mockReturnValue([]);
        act(() => {
          vi.runAllTimers();
        });

        // 820px: three columns of 268px.
        expect(tiles[0].style.width).toBe('268px');
        expect(tileOffset(tiles[2]).x).toBe(552);
      });

      it('resets the height a stopped slide left on the container', () => {
        const { container, result } = mountOpenDrawerGrid();

        slideTo(container, 820);
        getAnimations.mockReturnValue([]);
        act(() => {
          vi.runAllTimers();
        });

        // The packed height equals the height state held before the slide, so
        // only the node itself can still carry the interpolated value.
        expect(result.current.containerHeight).toBe(208);
        expect(container.style.height).toBe('208px');
      });

      it('repacks the settled layout for a tile that resized during the slide', () => {
        const { container, result } = mountOpenDrawerGrid();
        const tiles = Array.from(container.children) as HTMLElement[];
        const observer = MockResizeObserver.instances.at(-1);

        slideTo(container, 820);
        Object.defineProperty(tiles[0], 'offsetHeight', {
          configurable: true,
          value: 300,
        });
        act(() => {
          observer?.callback(
            [{ target: tiles[0] } as unknown as ResizeObserverEntry],
            observer as unknown as ResizeObserver,
          );
        });
        slideTo(container, 1000);
        act(() => {
          vi.runAllTimers();
        });

        expect(result.current.containerHeight).toBe(300);
      });

      it('follows a slide whose end changes while it is running', () => {
        const { container } = mountOpenDrawerGrid();
        const tiles = Array.from(container.children) as HTMLElement[];

        slideTo(container, 820);
        // A second transition now ends at 760px: 240px of margin, three
        // columns of 248px.
        getAnimations.mockReturnValue([
          {
            effect: new FakeKeyframeEffect(document.body, '240px'),
            transitionProperty: 'margin-right',
          } as unknown as Animation,
        ]);
        slideTo(container, 760);

        expect(tiles[0].style.width).toBe('248px');
        expect(tileOffset(tiles[2])).toEqual({ x: 512, y: 0 });
      });
    });

    it('observes tiles and repacks when intrinsic media heights arrive later', () => {
      const { container, result } = mountObservedContainer([100, 200, 50], {
        columns: { desktop: 2, mobile: 1, tablet: 2 },
        gap: 8,
        minColumnWidth: 240,
      });
      const tiles = Array.from(container.children) as HTMLElement[];
      const observer = MockResizeObserver.instances.at(-1);
      expect(observer?.observe).toHaveBeenCalledWith(container);
      for (const tile of tiles)
        expect(observer?.observe).toHaveBeenCalledWith(tile);
      expect(tileOffset(tiles[2]).y).toBe(108);

      Object.defineProperty(tiles[0], 'offsetHeight', {
        configurable: true,
        value: 400,
      });
      reportResize();

      expect(tileOffset(tiles[2])).toEqual({ x: 504, y: 208 });
      expect(result.current.containerHeight).toBe(400);
    });

    it('follows changed source order without moving DOM nodes into separate columns', () => {
      const { container, rerender } = mountObservedContainer([100, 200, 50], {
        columns: { desktop: 2, mobile: 1, tablet: 2 },
        gap: 8,
        minColumnWidth: 240,
      });
      const lastTile = container.lastElementChild as HTMLElement;
      container.prepend(lastTile);
      act(() => {
        rerender({ items: [{ id: '2' }, { id: '0' }, { id: '1' }] });
      });
      act(() => {
        vi.runAllTimers();
      });
      expect(container.firstElementChild).toBe(lastTile);
      expect(tileOffset(lastTile)).toEqual({ x: 0, y: 0 });
      expect(tileOffset(container.children[2] as HTMLElement).y).toBe(58);
    });

    it('clears the reserved height when the result set becomes empty', () => {
      const { container, result, rerender } = mountObservedContainer(
        [400, 200],
        {
          columns: { desktop: 2, mobile: 1, tablet: 2 },
          gap: 8,
          minColumnWidth: 240,
        },
      );
      expect(result.current.containerHeight).toBe(400);
      container.replaceChildren();
      act(() => {
        rerender({ items: [] });
        vi.runAllTimers();
      });
      expect(result.current.containerHeight).toBe(0);
      expect(result.current.isLayoutReady).toBe(false);
    });

    it('never positions a nested media element as another gallery tile', () => {
      const { container, result } = mountObservedContainer([200, 100], {
        columns: { desktop: 2, mobile: 1, tablet: 2 },
        gap: 8,
        minColumnWidth: 240,
      });
      const nested = document.createElement('div');
      nested.className = 'masonry-item';
      container.firstElementChild?.appendChild(nested);
      act(() => {
        result.current.recalculateLayout();
        vi.runAllTimers();
      });
      expect(nested.style.position).toBe('');
      expect(result.current.containerHeight).toBe(200);
    });

    it('positions items into columns and computes container height', () => {
      const container = createContainer([100, 200, 150, 120]);
      const items = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

      const { result } = renderHook(() =>
        useMasonryGrid(items, {
          columns: { desktop: 2, mobile: 1, tablet: 2 },
          gap: 10,
        }),
      );

      act(() => {
        result.current.containerRef.current = container;
      });

      act(() => {
        vi.runAllTimers();
      });

      expect(result.current.isLayoutReady).toBe(true);
      expect(result.current.containerHeight).toBeGreaterThan(0);

      const positioned = Array.from(
        container.querySelectorAll('.masonry-item'),
      ) as HTMLElement[];
      expect(positioned[0].style.position).toBe('absolute');
      expect(tileOffset(positioned[0])).toEqual({ x: 0, y: 0 });
      // Second item goes to the second column on the first row
      expect(tileOffset(positioned[1]).x).toBe(505);
      // Third item lands in the shortest column (first, height 100+10)
      expect(tileOffset(positioned[2]).y).toBe(110);
    });

    it('recalculates on demand and on window resize', () => {
      const container = createContainer([100, 100]);
      const items = [{ id: 'a' }, { id: 'b' }];

      const { result } = renderHook(() =>
        useMasonryGrid(items, {
          columns: { desktop: 2, mobile: 1, tablet: 2 },
          gap: 10,
        }),
      );

      act(() => {
        result.current.containerRef.current = container;
      });
      act(() => {
        vi.runAllTimers();
      });
      expect(result.current.isLayoutReady).toBe(true);

      act(() => {
        result.current.recalculateLayout();
        vi.runAllTimers();
      });
      expect(result.current.isLayoutReady).toBe(true);

      act(() => {
        window.dispatchEvent(new Event('resize'));
        vi.runAllTimers();
      });
      expect(result.current.containerHeight).toBeGreaterThan(0);
    });

    function countStyleWrites(container: HTMLElement, run: () => void) {
      const observer = new MutationObserver(() => undefined);
      observer.observe(container, {
        attributeFilter: ['style'],
        attributes: true,
        subtree: true,
      });
      run();
      // The container's height belongs to React, which already holds the
      // packed value in a real page; this bare node has none to match.
      const records = observer
        .takeRecords()
        .filter((record) => record.target !== container);
      observer.disconnect();
      return {
        tiles: new Set(records.map((record) => record.target)).size,
        writes: records.length,
      };
    }

    it('writes no tile styles when a repack finds every slot unchanged', () => {
      const { container } = mountObservedContainer(
        Array.from({ length: 12 }, () => 100),
        {
          columns: { desktop: 5, mobile: 1, tablet: 3 },
          gap: 8,
          minColumnWidth: 240,
        },
      );

      const cost = countStyleWrites(container, reportResize);

      expect(cost).toEqual({ tiles: 0, writes: 0 });
    });

    it('touches no other tile when the last tile grows', () => {
      const { container } = mountObservedContainer(
        Array.from({ length: 12 }, () => 100),
        {
          columns: { desktop: 5, mobile: 1, tablet: 3 },
          gap: 8,
          minColumnWidth: 240,
        },
      );
      const last = container.lastElementChild as HTMLElement;
      Object.defineProperty(last, 'offsetHeight', {
        configurable: true,
        value: 300,
      });

      const cost = countStyleWrites(container, reportResize);

      expect(cost).toEqual({ tiles: 0, writes: 0 });
    });

    it('skips layout while the container has zero width', () => {
      const container = document.createElement('div');
      Object.defineProperty(container, 'clientWidth', { value: 0 });
      const item = document.createElement('div');
      item.className = 'masonry-item';
      container.appendChild(item);
      document.body.appendChild(container);

      const { result } = renderHook(() => useMasonryGrid([{ id: 'a' }]));

      act(() => {
        result.current.containerRef.current = container;
      });
      act(() => {
        vi.runAllTimers();
      });

      expect(result.current.isLayoutReady).toBe(false);
      expect(result.current.containerHeight).toBe(0);
    });

    it('batches multiple ResizeObserver notifications within one animation frame', () => {
      const queuedFrames: FrameRequestCallback[] = [];
      vi.stubGlobal(
        'requestAnimationFrame',
        (callback: FrameRequestCallback) => {
          queuedFrames.push(callback);
          return queuedFrames.length;
        },
      );

      const { container } = mountObservedContainer([100, 100, 100], {
        columns: { desktop: 2, mobile: 1, tablet: 2 },
        gap: 8,
        minColumnWidth: 240,
      });
      // Drain initial layout rAFs
      while (queuedFrames.length > 0) {
        act(() => {
          queuedFrames.shift()?.(0);
        });
      }

      const observer = MockResizeObserver.instances.at(-1);
      const tiles = Array.from(container.children) as HTMLElement[];
      Object.defineProperty(tiles[0], 'offsetHeight', {
        configurable: true,
        value: 250,
      });

      act(() => {
        observer?.callback(
          [{ target: tiles[0] } as unknown as ResizeObserverEntry],
          observer as unknown as ResizeObserver,
        );
        observer?.callback(
          [{ target: tiles[1] } as unknown as ResizeObserverEntry],
          observer as unknown as ResizeObserver,
        );
        observer?.callback(
          [{ target: tiles[2] } as unknown as ResizeObserverEntry],
          observer as unknown as ResizeObserver,
        );
      });

      expect(queuedFrames).toHaveLength(1);

      act(() => {
        queuedFrames.shift()?.(0);
        vi.runAllTimers();
      });
      while (queuedFrames.length > 0) {
        act(() => {
          queuedFrames.shift()?.(0);
        });
      }

      expect(tileOffset(tiles[2])).toEqual({ x: 504, y: 108 });
    });

    it('skips per-tile ResizeObserver registration for pre-sized tiles and packs from stored aspect ratio before DOM heights exist', () => {
      const container = document.createElement('div');
      Object.defineProperty(container, 'clientWidth', {
        configurable: true,
        value: 1000,
      });

      // Two pre-sized tiles (1:1 and 2:1) whose DOM heights are still 0 before media loads,
      // plus one unsized tile that still needs per-tile observation.
      const preSizedSquare = document.createElement('div');
      preSizedSquare.className = 'masonry-item';
      const squareInner = document.createElement('div');
      squareInner.dataset.masonryAspectRatio = '1000 / 1000';
      preSizedSquare.appendChild(squareInner);

      const preSizedLandscape = document.createElement('div');
      preSizedLandscape.className = 'masonry-item';
      const landscapeInner = document.createElement('div');
      landscapeInner.dataset.masonryAspectRatio = '16 / 8';
      preSizedLandscape.appendChild(landscapeInner);

      const unsizedTile = document.createElement('div');
      unsizedTile.className = 'masonry-item';
      Object.defineProperty(unsizedTile, 'offsetHeight', {
        configurable: true,
        value: 120,
      });

      container.append(preSizedSquare, preSizedLandscape, unsizedTile);
      document.body.appendChild(container);

      const layout = renderHook(
        ({ items }: { items: { id: string }[] }) =>
          useMasonryGrid(items, {
            columns: { desktop: 2, mobile: 1, tablet: 2 },
            gap: 8,
            minColumnWidth: 240,
          }),
        { initialProps: { items: [] as { id: string }[] } },
      );

      act(() => {
        layout.result.current.containerRef.current = container;
        layout.rerender({ items: [{ id: 'sq' }, { id: 'land' }, { id: 'u' }] });
      });
      act(() => {
        vi.runAllTimers();
      });

      const observer = MockResizeObserver.instances.at(-1);
      expect(observer?.observe).toHaveBeenCalledWith(container);
      expect(observer?.observe).not.toHaveBeenCalledWith(preSizedSquare);
      expect(observer?.observe).not.toHaveBeenCalledWith(preSizedLandscape);
      expect(observer?.observe).toHaveBeenCalledWith(unsizedTile);

      // Column width = (1000 - 8) / 2 = 496px.
      // Tile 0 (1:1) height = 496px, Tile 1 (2:1) height = 248px -> Tile 2 packs under Tile 1 at y = 248 + 8 = 256px!
      expect(tileOffset(unsizedTile)).toEqual({ x: 504, y: 256 });
      expect(layout.result.current.containerHeight).toBe(496);
    });

    it('ignores ResizeObserver tile notifications whose height matches the packed height', () => {
      const queuedFrames: FrameRequestCallback[] = [];
      vi.stubGlobal(
        'requestAnimationFrame',
        (callback: FrameRequestCallback) => {
          queuedFrames.push(callback);
          return queuedFrames.length;
        },
      );

      const { container } = mountObservedContainer([100, 200], {
        columns: { desktop: 2, mobile: 1, tablet: 2 },
        gap: 8,
        minColumnWidth: 240,
      });
      while (queuedFrames.length > 0) {
        act(() => {
          queuedFrames.shift()?.(0);
        });
      }

      const observer = MockResizeObserver.instances.at(-1);
      const tiles = Array.from(container.children) as HTMLElement[];

      act(() => {
        observer?.callback(
          [
            {
              contentRect: { height: 100 },
              target: tiles[0],
            } as unknown as ResizeObserverEntry,
          ],
          observer as unknown as ResizeObserver,
        );
      });

      expect(queuedFrames).toHaveLength(0);
    });
  });
});
