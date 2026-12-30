import { act, fireEvent, render, screen } from '@testing-library/react';
import Masonry from '@ui/display/masonry/Masonry';
import { MasonryTilePin } from '@ui/display/masonry/MasonryPinContext';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

function ActionTile({ id }: { id: string }) {
  const [isBusy, setIsBusy] = useState(false);
  return (
    <div>
      {isBusy ? <MasonryTilePin id={id} /> : null}
      <button type="button" onClick={() => setIsBusy((prev) => !prev)}>
        {id}
      </button>
    </div>
  );
}

describe('Masonry', () => {
  it('preserves native media ratios in one full-width layout', () => {
    const { container } = render(
      <Masonry>
        <div key="portrait" style={{ aspectRatio: '9 / 16' }}>
          Portrait
        </div>
        <div key="landscape" style={{ aspectRatio: '16 / 9' }}>
          Landscape
        </div>
        <div key="square" style={{ aspectRatio: '1 / 1' }}>
          Square
        </div>
      </Masonry>,
    );

    const masonry = container.querySelector('[data-masonry-layout="ordered"]');
    expect(masonry).toHaveStyle({ gap: '8px', width: '100%' });
    expect(screen.getByText('Portrait')).toHaveStyle({ aspectRatio: '9 / 16' });
    expect(screen.getByText('Landscape')).toHaveStyle({
      aspectRatio: '16 / 9',
    });
    expect(screen.getByText('Square')).toHaveStyle({ aspectRatio: '1 / 1' });
    expect(
      Array.from(masonry?.children ?? [], (item) => item.textContent),
    ).toEqual(['Portrait', 'Landscape', 'Square']);
  });

  it('supports readable preview columns without changing the library defaults', () => {
    const { container } = render(
      <Masonry minColumnWidth={420} maxColumns={2} gap={24}>
        <div key="post">Post</div>
      </Masonry>,
    );
    expect(
      container.querySelector('[data-masonry-layout="ordered"]'),
    ).toHaveStyle({
      gap: '24px',
      gridTemplateColumns:
        'repeat(auto-fill, minmax(max(min(100%, 420px), calc((100% - 24px) / 2)), 1fr))',
    });
  });

  it('caps the server-rendered fallback grid at maxColumns', () => {
    const { container } = render(
      <Masonry maxColumns={3}>
        <div key="post">Post</div>
      </Masonry>,
    );
    expect(
      container.querySelector('[data-masonry-layout="ordered"]'),
    ).toHaveStyle({
      gridTemplateColumns:
        'repeat(auto-fill, minmax(max(min(100%, 240px), calc((100% - 16px) / 3)), 1fr))',
    });
  });

  it('exposes list roles only when isList is set', () => {
    const { container, rerender } = render(
      <Masonry isList>
        <div key="a">A</div>
        <div key="b">B</div>
      </Masonry>,
    );
    expect(screen.getByRole('list')).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(2);

    rerender(
      <Masonry>
        <div key="a">A</div>
      </Masonry>,
    );
    expect(container.querySelector('[role="list"]')).toBeNull();
    expect(container.querySelector('[role="listitem"]')).toBeNull();
  });

  it('keeps keyed tile identity and keyboard order when the sort changes', () => {
    const first = (
      <button key="first" type="button">
        First
      </button>
    );
    const second = (
      <button key="second" type="button">
        Second
      </button>
    );
    const { rerender } = render(<Masonry>{[first, second]}</Masonry>);
    const firstButton = screen.getByRole('button', { name: 'First' });
    const secondButton = screen.getByRole('button', { name: 'Second' });

    rerender(<Masonry>{[second, first]}</Masonry>);

    expect(screen.getAllByRole('button')).toEqual([secondButton, firstButton]);
    expect(screen.getByRole('button', { name: 'First' })).toBe(firstButton);
  });

  it('removes every tile when the results become empty', () => {
    const { container, rerender } = render(
      <Masonry>
        <div key="result">Result</div>
      </Masonry>,
    );
    expect(screen.getByText('Result')).toBeInTheDocument();

    rerender(<Masonry>{[]}</Masonry>);

    expect(container.querySelector('[data-masonry-item]')).toBeNull();
    expect(screen.queryByText('Result')).not.toBeInTheDocument();
  });

  describe('virtualized windowing', () => {
    const originalClientWidth = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'clientWidth',
    );
    const originalGetBoundingClientRect =
      HTMLElement.prototype.getBoundingClientRect;

    afterEach(() => {
      if (originalClientWidth) {
        Object.defineProperty(
          HTMLElement.prototype,
          'clientWidth',
          originalClientWidth,
        );
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, 'clientWidth');
      }
      HTMLElement.prototype.getBoundingClientRect =
        originalGetBoundingClientRect;
      vi.unstubAllGlobals();
    });

    it('ends every column on one line when asked to, and only then', () => {
      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        value: 1000,
      });
      const ratios = [4 / 5, 9 / 16, 1, 4 / 5, 1, 9 / 16, 4 / 5, 4 / 5];
      const wall = (evenEndMinItems?: number) => (
        <Masonry
          evenEndMinItems={evenEndMinItems}
          getItemAspectRatio={(ratio) => ratio}
          getItemKey={(_, index) => String(index)}
          items={ratios}
          renderItem={(_, index) => <button type="button">{index}</button>}
        />
      );
      const columnBottoms = (container: HTMLElement) => {
        const bottoms = new Map<string, number>();
        for (const tile of container.querySelectorAll<HTMLElement>(
          '.masonry-item',
        )) {
          const [, x, y] =
            /translate3d\(([\d.]+)px, ([\d.]+)px/.exec(tile.style.transform) ??
            [];
          const height = Number(
            tile.style.height.replace('px', '') ||
              tile.dataset.masonryPackedHeight,
          );
          bottoms.set(x, Math.max(bottoms.get(x) ?? 0, Number(y) + height));
        }
        return [...bottoms.values()].map(Math.round);
      };

      const { container, rerender } = render(wall());
      expect(new Set(columnBottoms(container)).size).toBeGreaterThan(1);

      rerender(wall(8));
      expect(columnBottoms(container).length).toBeGreaterThan(1);
      expect(new Set(columnBottoms(container)).size).toBe(1);
    });

    it('mounts only visible plus overscan tiles for 200 items and swaps tiles on scroll', () => {
      let scrollY = 0;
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

      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get() {
          return (this as HTMLElement).dataset?.masonryLayout === 'ordered'
            ? 1200
            : 0;
        },
      });
      HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.dataset?.masonryLayout === 'ordered') {
          return {
            bottom: 15_092 - scrollY,
            height: 15_092,
            left: 0,
            right: 1200,
            toJSON: () => ({}),
            top: -scrollY,
            width: 1200,
            x: 0,
            y: -scrollY,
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

      const items = Array.from({ length: 200 }, (_, index) => ({
        aspectRatio: '1 / 1',
        id: `asset-${index}`,
      }));

      const { container } = render(
        <Masonry
          getItemAspectRatio={(item) => item.aspectRatio}
          getItemKey={(item) => item.id}
          isList
          items={items}
          overscanPx={400}
          renderItem={(item) => <div>{item.id}</div>}
        />,
      );

      const grid = container.querySelector(
        '[data-masonry-layout="ordered"]',
      ) as HTMLElement;
      expect(grid).toHaveAttribute('data-masonry-virtualized', 'true');
      expect(grid).toHaveAttribute('role', 'list');
      expect(grid.style.height).toBe('15092px');

      const mountedInitial = screen.getAllByRole('listitem');
      expect(mountedInitial.length).toBeGreaterThan(0);
      expect(mountedInitial.length).toBeLessThan(32);
      expect(screen.getByText('asset-0')).toBeInTheDocument();
      expect(screen.queryByText('asset-120')).not.toBeInTheDocument();

      scrollY = 9060;
      act(() => {
        window.dispatchEvent(new Event('scroll'));
      });

      expect(grid.style.height).toBe('15092px');
      expect(screen.queryByText('asset-0')).not.toBeInTheDocument();
      expect(screen.getByText('asset-120')).toBeInTheDocument();
    });

    it('renders all items when the container has zero width (SSR / unmeasured fallback)', () => {
      const items = Array.from({ length: 30 }, (_, index) => ({
        id: `fallback-${index}`,
      }));

      const { container } = render(
        <Masonry
          getItemKey={(item) => item.id}
          items={items}
          renderItem={(item) => <div>{item.id}</div>}
        />,
      );

      expect(container.querySelectorAll('[data-masonry-item]')).toHaveLength(
        30,
      );
    });

    it('keeps a tile mounted across scroll while MasonryTilePin is active and unmounts once released', () => {
      let scrollY = 0;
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

      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get() {
          return (this as HTMLElement).dataset?.masonryLayout === 'ordered'
            ? 1200
            : 0;
        },
      });
      HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.dataset?.masonryLayout === 'ordered') {
          return {
            bottom: 15_092 - scrollY,
            height: 15_092,
            left: 0,
            right: 1200,
            toJSON: () => ({}),
            top: -scrollY,
            width: 1200,
            x: 0,
            y: -scrollY,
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

      const items = Array.from({ length: 200 }, (_, index) => ({
        aspectRatio: '1 / 1',
        id: `asset-${index}`,
      }));

      render(
        <Masonry
          getItemAspectRatio={(item) => item.aspectRatio}
          getItemKey={(item) => item.id}
          items={items}
          overscanPx={400}
          renderItem={(item) => <ActionTile id={item.id} />}
        />,
      );

      // Start an in-flight action on asset-0
      fireEvent.click(screen.getByRole('button', { name: 'asset-0' }));

      // Scroll far past asset-0: asset-1 unmounts, but pinned asset-0 stays mounted
      scrollY = 9060;
      act(() => {
        window.dispatchEvent(new Event('scroll'));
      });

      expect(
        screen.getByRole('button', { name: 'asset-0' }),
      ).toBeInTheDocument();
      expect(
        screen.queryByRole('button', { name: 'asset-1' }),
      ).not.toBeInTheDocument();

      // Finish the in-flight action -> asset-0 unpins and unmounts
      fireEvent.click(screen.getByRole('button', { name: 'asset-0' }));
      expect(
        screen.queryByRole('button', { name: 'asset-0' }),
      ).not.toBeInTheDocument();
    });

    it('walks Tab and Shift+Tab past non-focusable neighbor tiles across window boundaries at overscanPx=0', () => {
      let scrollY = 0;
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

      Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
        configurable: true,
        get() {
          return (this as HTMLElement).dataset?.masonryLayout === 'ordered'
            ? 1200
            : 0;
        },
      });
      HTMLElement.prototype.getBoundingClientRect = function () {
        if (this.dataset?.masonryLayout === 'ordered') {
          return {
            bottom: 15_092 - scrollY,
            height: 15_092,
            left: 0,
            right: 1200,
            toJSON: () => ({}),
            top: -scrollY,
            width: 1200,
            x: 0,
            y: -scrollY,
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

      // Tiles 12..13 and all tiles >= 15 are non-focusable; tiles 0..11 and 14 are focusable
      const items = Array.from({ length: 40 }, (_, index) => ({
        aspectRatio: '1 / 1',
        focusable: index <= 11 || index === 14,
        id: `tile-${index}`,
      }));

      render(
        <div>
          <button type="button">Before grid</button>
          <Masonry
            getItemAspectRatio={(item) => item.aspectRatio}
            getItemKey={(item) => item.id}
            items={items}
            overscanPx={0}
            renderItem={(item) =>
              item.focusable ? (
                <button type="button">{item.id}</button>
              ) : (
                <div>{item.id}</div>
              )
            }
            virtualizeThreshold={0}
          />
          <button type="button">After grid</button>
        </div>,
      );

      // Focus the last focusable tile in the initial viewport (tile-11)
      const tile11Button = screen.getByRole('button', { name: 'tile-11' });
      act(() => {
        tile11Button.focus();
      });
      expect(
        screen.queryByRole('button', { name: 'tile-14' }),
      ).not.toBeInTheDocument();

      // Press Tab -> skips non-focusable tile-12 & tile-13, mounts & focuses tile-14
      fireEvent.keyDown(tile11Button, { key: 'Tab' });
      const tile14Button = screen.getByRole('button', { name: 'tile-14' });
      expect(document.activeElement).toBe(tile14Button);

      // Scroll far enough that tile-11 would otherwise be unmounted, then Shift+Tab back from tile-14
      scrollY = 1200;
      act(() => {
        window.dispatchEvent(new Event('scroll'));
      });
      expect(
        screen.queryByRole('button', { name: 'tile-11' }),
      ).not.toBeInTheDocument();

      fireEvent.keyDown(tile14Button, { key: 'Tab', shiftKey: true });
      const remountedTile11 = screen.getByRole('button', { name: 'tile-11' });
      expect(document.activeElement).toBe(remountedTile11);

      // Tab from tile-14 past unmounted trailing non-focusable tiles 15..39 -> exits to "After grid"
      act(() => {
        tile14Button.focus();
      });
      fireEvent.keyDown(tile14Button, { key: 'Tab' });
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'After grid' }),
      );
    });
  });
});
