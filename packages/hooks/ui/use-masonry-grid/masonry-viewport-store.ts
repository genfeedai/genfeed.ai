import { getMeasuredHeightCacheKey } from './masonry-windowing.util';
import { resolveSettledContainerWidth } from './settled-container-width.util';

const SCROLLABLE_OVERFLOW_VALUES = new Set(['auto', 'scroll', 'overlay']);
const HEIGHT_TOLERANCE_PX = 0.5;
const WIDTH_TOLERANCE_PX = 1.5;
const TRANSITION_SETTLE_MS = 250;
const MAX_HEIGHT_CACHE_ENTRIES = 2000;
const INTERSECTION_THRESHOLDS = [0, 0.25, 0.5, 0.75, 1];

interface MasonryWidthTransition {
  fromWidth: number;
  settledWidth: number;
}

interface MasonryViewportSnapshot {
  containerWidth: number;
  focusedId: string | null;
  measurementVersion: number;
  transition: MasonryWidthTransition | null;
  viewportBottom: number;
  viewportTop: number;
  viewportWidth: number;
}

export const SERVER_VIEWPORT_SNAPSHOT: MasonryViewportSnapshot = {
  containerWidth: 0,
  focusedId: null,
  measurementVersion: 0,
  transition: null,
  viewportBottom: 0,
  viewportTop: 0,
  viewportWidth: 0,
};

interface MasonryViewportStore {
  attachContainer: (node: HTMLDivElement) => () => void;
  getMeasuredHeights: (_version: number) => ReadonlyMap<string, number>;
  getSnapshot: () => MasonryViewportSnapshot;
  observeItem: (id: string, node: HTMLElement) => () => void;
  subscribe: (listener: () => void) => () => void;
}

/**
 * Finds the nearest scrolling ancestor (`overflow-y` / `overflow` of `auto`,
 * `scroll`, or `overlay`). Returns `null` when the document `window` scrolls.
 */
function findScrollContainer(element: HTMLElement): HTMLElement | null {
  let parent = element.parentElement;
  while (
    parent &&
    parent !== document.body &&
    parent !== document.documentElement
  ) {
    const style = getComputedStyle(parent);
    if (
      SCROLLABLE_OVERFLOW_VALUES.has(style.overflowY) ||
      SCROLLABLE_OVERFLOW_VALUES.has(style.overflow)
    ) {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
}

function readViewportBounds(
  container: HTMLElement,
  scrollContainer: HTMLElement | null,
): { viewportBottom: number; viewportTop: number } {
  const containerRect = container.getBoundingClientRect();
  const windowHeight = window.innerHeight;

  if (scrollContainer) {
    const scrollRect = scrollContainer.getBoundingClientRect();
    if (scrollRect.height > 0) {
      const visibleTop = Math.max(0, scrollRect.top);
      const visibleBottom =
        windowHeight > 0
          ? Math.min(windowHeight, scrollRect.bottom)
          : scrollRect.bottom;
      return {
        viewportBottom: Math.round(visibleBottom - containerRect.top),
        viewportTop: Math.round(visibleTop - containerRect.top),
      };
    }
  }

  return {
    viewportBottom: Math.round(windowHeight - containerRect.top),
    viewportTop: Math.round(-containerRect.top),
  };
}

function findDirectTileId(
  target: EventTarget | null,
  container: HTMLElement,
): string | null {
  let node = target instanceof Element ? target : null;
  while (node && node !== container) {
    if (node.parentElement === container) {
      return node.getAttribute('data-masonry-item');
    }
    node = node.parentElement;
  }
  return null;
}

function readTileDimensions(
  node: HTMLElement,
  entry?: ResizeObserverEntry,
): { height: number; width: number } {
  const rect = node.getBoundingClientRect();
  const entryHeight = entry?.contentRect?.height;
  const height =
    typeof entryHeight === 'number' && entryHeight > 0
      ? entryHeight
      : rect.height || node.offsetHeight || node.scrollHeight;
  const styleWidth = Number.parseFloat(node.style.width);
  const entryWidth = entry?.contentRect?.width;
  const width =
    Number.isFinite(styleWidth) && styleWidth > 0
      ? styleWidth
      : typeof entryWidth === 'number' && entryWidth > 0
        ? entryWidth
        : rect.width || node.offsetWidth;
  return { height, width };
}

function isSameTransition(
  left: MasonryWidthTransition | null,
  right: MasonryWidthTransition | null,
): boolean {
  if (left === right) {
    return true;
  }
  if (!left || !right) {
    return false;
  }
  return (
    left.fromWidth === right.fromWidth &&
    left.settledWidth === right.settledWidth
  );
}

function isSameSnapshot(
  left: MasonryViewportSnapshot,
  right: MasonryViewportSnapshot,
): boolean {
  return (
    left.containerWidth === right.containerWidth &&
    left.viewportWidth === right.viewportWidth &&
    left.viewportTop === right.viewportTop &&
    left.viewportBottom === right.viewportBottom &&
    left.focusedId === right.focusedId &&
    left.measurementVersion === right.measurementVersion &&
    isSameTransition(left.transition, right.transition)
  );
}

function isOffscreenWindow(
  viewportTop: number,
  viewportBottom: number,
  containerHeight: number,
  overscanPx: number,
): 'above' | 'below' | null {
  if (viewportBottom + overscanPx < 0) {
    return 'below';
  }
  if (containerHeight > 0 && viewportTop - overscanPx > containerHeight) {
    return 'above';
  }
  return null;
}

function pruneMeasuredHeights(
  cache: Map<string, number>,
  activeWidthBucket: number,
): void {
  if (cache.size <= MAX_HEIGHT_CACHE_ENTRIES) {
    return;
  }
  const activeSuffix = `@${activeWidthBucket}`;
  for (const key of cache.keys()) {
    if (!key.endsWith(activeSuffix)) {
      cache.delete(key);
    }
  }
}

function resolveNextTransition(
  node: HTMLElement,
  currentWidth: number,
  snapshot: MasonryViewportSnapshot,
): MasonryWidthTransition | null {
  const previousTransition = snapshot.transition;
  const settledWidth = resolveSettledContainerWidth(node);

  if (
    settledWidth !== null &&
    Math.abs(settledWidth - currentWidth) >= WIDTH_TOLERANCE_PX
  ) {
    if (
      previousTransition &&
      Math.abs(settledWidth - previousTransition.settledWidth) <
        WIDTH_TOLERANCE_PX
    ) {
      return previousTransition;
    }
    return {
      fromWidth:
        snapshot.containerWidth > 0 ? snapshot.containerWidth : currentWidth,
      settledWidth,
    };
  }

  if (!previousTransition) {
    return null;
  }

  const span = previousTransition.settledWidth - previousTransition.fromWidth;
  const progress =
    Math.abs(span) < WIDTH_TOLERANCE_PX
      ? 1
      : (currentWidth - previousTransition.fromWidth) / span;
  if (
    Math.abs(currentWidth - previousTransition.settledWidth) <
      WIDTH_TOLERANCE_PX ||
    progress < -0.05 ||
    progress >= 1
  ) {
    return null;
  }

  return previousTransition;
}

class MasonryViewportStoreImpl implements MasonryViewportStore {
  private readonly listeners = new Set<() => void>();
  private readonly measuredHeights = new Map<string, number>();
  private readonly observedItems = new Map<HTMLElement, string>();
  private readonly overscanPx: number;

  private snapshot: MasonryViewportSnapshot = SERVER_VIEWPORT_SNAPSHOT;
  private container: HTMLDivElement | null = null;
  private scrollContainer: HTMLElement | null = null;
  private tileResizeObserver: ResizeObserver | null = null;
  private intersectionObserver: IntersectionObserver | null = null;
  private scrollFrameId: number | null = null;
  private isScrollFrameScheduled = false;
  private measureFrameId: number | null = null;
  private isMeasureFrameScheduled = false;
  private transitionSettleTimer: ReturnType<typeof setTimeout> | null = null;
  private hasDeferredMeasurements = false;
  private pendingContainerResize = false;
  private activeCleanup: (() => void) | null = null;

  constructor(overscanPx: number) {
    this.overscanPx = overscanPx;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): MasonryViewportSnapshot => this.snapshot;

  getMeasuredHeights = (): ReadonlyMap<string, number> => this.measuredHeights;

  private emit(next: MasonryViewportSnapshot): void {
    if (isSameSnapshot(this.snapshot, next)) {
      return;
    }
    this.snapshot = next;
    for (const listener of this.listeners) {
      listener();
    }
  }

  private clearTransitionTimer(): void {
    if (this.transitionSettleTimer !== null) {
      clearTimeout(this.transitionSettleTimer);
      this.transitionSettleTimer = null;
    }
  }

  private scheduleTransitionSettle(): void {
    this.clearTransitionTimer();
    this.transitionSettleTimer = setTimeout(() => {
      this.transitionSettleTimer = null;
      if (this.snapshot.transition !== null) {
        const bump = this.hasDeferredMeasurements ? 1 : 0;
        this.hasDeferredMeasurements = false;
        this.emit({
          ...this.snapshot,
          measurementVersion: this.snapshot.measurementVersion + bump,
          transition: null,
        });
      }
    }, TRANSITION_SETTLE_MS);
  }

  private scheduleMeasurementEmit(): void {
    if (this.snapshot.transition !== null) {
      this.hasDeferredMeasurements = true;
      return;
    }
    if (this.isMeasureFrameScheduled) {
      return;
    }
    this.isMeasureFrameScheduled = true;
    const frameId = requestAnimationFrame(() => {
      this.isMeasureFrameScheduled = false;
      this.measureFrameId = null;
      this.emit({
        ...this.snapshot,
        measurementVersion: this.snapshot.measurementVersion + 1,
      });
    });
    if (this.isMeasureFrameScheduled) {
      this.measureFrameId = frameId;
    }
  }

  private recordTileHeight(id: string, width: number, height: number): boolean {
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    ) {
      return false;
    }
    const key = getMeasuredHeightCacheKey(id, width);
    const previous = this.measuredHeights.get(key);
    if (
      previous !== undefined &&
      Math.abs(height - previous) <= HEIGHT_TOLERANCE_PX
    ) {
      return false;
    }
    this.measuredHeights.set(key, height);
    pruneMeasuredHeights(this.measuredHeights, Math.round(width));
    return true;
  }

  private ensureTileObserver(): ResizeObserver | null {
    if (this.tileResizeObserver || typeof ResizeObserver === 'undefined') {
      return this.tileResizeObserver;
    }
    this.tileResizeObserver = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const node = entry.target as HTMLElement;
        const id = this.observedItems.get(node);
        if (!id) {
          continue;
        }
        const { height, width } = readTileDimensions(node, entry);
        if (this.recordTileHeight(id, width, height)) {
          changed = true;
        }
      }
      if (changed) {
        this.scheduleMeasurementEmit();
      }
    });
    return this.tileResizeObserver;
  }

  private scheduleSync = (isContainerResize = false): void => {
    if (isContainerResize) {
      this.pendingContainerResize = true;
    }
    if (this.isScrollFrameScheduled) {
      return;
    }
    this.isScrollFrameScheduled = true;
    const frameId = requestAnimationFrame(() => {
      this.isScrollFrameScheduled = false;
      this.scrollFrameId = null;
      const wasResize = this.pendingContainerResize;
      this.pendingContainerResize = false;
      this.syncFromDom(wasResize);
    });
    if (this.isScrollFrameScheduled) {
      this.scrollFrameId = frameId;
    }
  };

  private syncFromDom(isContainerResize: boolean): void {
    if (!this.container) {
      return;
    }
    const currentWidth = this.container.clientWidth;
    const viewportWidth = window.innerWidth;
    const { viewportTop, viewportBottom } = readViewportBounds(
      this.container,
      this.scrollContainer,
    );

    let nextTransition = this.snapshot.transition;
    let nextMeasurementVersion = this.snapshot.measurementVersion;

    if (isContainerResize) {
      nextTransition = resolveNextTransition(
        this.container,
        currentWidth,
        this.snapshot,
      );
      if (nextTransition) {
        this.scheduleTransitionSettle();
      } else if (this.snapshot.transition !== null) {
        this.clearTransitionTimer();
        if (this.hasDeferredMeasurements) {
          this.hasDeferredMeasurements = false;
          nextMeasurementVersion += 1;
        }
      }
    }

    const isGeometryUnchanged =
      currentWidth === this.snapshot.containerWidth &&
      viewportWidth === this.snapshot.viewportWidth &&
      isSameTransition(nextTransition, this.snapshot.transition) &&
      nextMeasurementVersion === this.snapshot.measurementVersion;

    if (isGeometryUnchanged) {
      const containerHeight =
        this.container.offsetHeight ||
        this.container.getBoundingClientRect().height;
      const previousOffscreen = isOffscreenWindow(
        this.snapshot.viewportTop,
        this.snapshot.viewportBottom,
        containerHeight,
        this.overscanPx,
      );
      const nextOffscreen = isOffscreenWindow(
        viewportTop,
        viewportBottom,
        containerHeight,
        this.overscanPx,
      );
      if (previousOffscreen !== null && previousOffscreen === nextOffscreen) {
        return;
      }
    }

    this.emit({
      ...this.snapshot,
      containerWidth: currentWidth,
      measurementVersion: nextMeasurementVersion,
      transition: nextTransition,
      viewportBottom,
      viewportTop,
      viewportWidth,
    });
  }

  private attachIntersectionObserver(node: HTMLDivElement): void {
    this.intersectionObserver?.disconnect();
    this.intersectionObserver = null;
    if (typeof IntersectionObserver === 'undefined') {
      return;
    }
    this.intersectionObserver = new IntersectionObserver(
      () => this.scheduleSync(false),
      {
        root: this.scrollContainer,
        rootMargin: `${this.overscanPx}px 0px ${this.overscanPx}px 0px`,
        threshold: INTERSECTION_THRESHOLDS,
      },
    );
    this.intersectionObserver.observe(node);
  }

  attachContainer = (node: HTMLDivElement): (() => void) => {
    this.activeCleanup?.();
    this.container = node;
    this.scrollContainer = findScrollContainer(node);

    const handleScroll = () => this.scheduleSync(false);
    const handleFocusIn = (event: FocusEvent) => {
      const tileId = findDirectTileId(event.target, node);
      if (tileId !== this.snapshot.focusedId) {
        this.emit({ ...this.snapshot, focusedId: tileId });
      }
    };
    const handleFocusOut = (event: FocusEvent) => {
      if (
        event.relatedTarget instanceof Node &&
        node.contains(event.relatedTarget)
      ) {
        return;
      }
      if (this.snapshot.focusedId !== null) {
        this.emit({ ...this.snapshot, focusedId: null });
      }
    };
    const handleWindowResize = () => {
      const nextScrollContainer = findScrollContainer(node);
      if (nextScrollContainer !== this.scrollContainer) {
        this.scrollContainer?.removeEventListener('scroll', handleScroll);
        this.scrollContainer = nextScrollContainer;
        this.scrollContainer?.addEventListener('scroll', handleScroll, {
          passive: true,
        });
        this.attachIntersectionObserver(node);
      }
      this.scheduleSync(true);
    };

    this.scrollContainer?.addEventListener('scroll', handleScroll, {
      passive: true,
    });
    window.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener('resize', handleWindowResize, { passive: true });
    node.addEventListener('focusin', handleFocusIn);
    node.addEventListener('focusout', handleFocusOut);

    const containerResizeObserver =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => this.scheduleSync(true))
        : null;
    containerResizeObserver?.observe(node);
    this.attachIntersectionObserver(node);
    this.syncFromDom(false);

    const cleanup = () => {
      this.isScrollFrameScheduled = false;
      if (this.scrollFrameId !== null) {
        cancelAnimationFrame(this.scrollFrameId);
        this.scrollFrameId = null;
      }
      this.isMeasureFrameScheduled = false;
      if (this.measureFrameId !== null) {
        cancelAnimationFrame(this.measureFrameId);
        this.measureFrameId = null;
      }
      this.clearTransitionTimer();
      this.scrollContainer?.removeEventListener('scroll', handleScroll);
      window.removeEventListener('scroll', handleScroll);
      window.removeEventListener('resize', handleWindowResize);
      node.removeEventListener('focusin', handleFocusIn);
      node.removeEventListener('focusout', handleFocusOut);
      containerResizeObserver?.disconnect();
      this.intersectionObserver?.disconnect();
      this.intersectionObserver = null;
      this.tileResizeObserver?.disconnect();
      this.tileResizeObserver = null;
      this.observedItems.clear();
      if (this.container === node) {
        this.container = null;
        this.scrollContainer = null;
      }
      if (this.activeCleanup === cleanup) {
        this.activeCleanup = null;
      }
    };

    this.activeCleanup = cleanup;
    return cleanup;
  };

  observeItem = (id: string, node: HTMLElement): (() => void) => {
    this.observedItems.set(node, id);
    const { height, width } = readTileDimensions(node);
    if (this.recordTileHeight(id, width, height)) {
      this.scheduleMeasurementEmit();
    }
    this.ensureTileObserver()?.observe(node);

    return () => {
      this.observedItems.delete(node);
      this.tileResizeObserver?.unobserve(node);
    };
  };
}

/**
 * External browser-subscription store for a virtualized masonry container.
 * Uses React 19 ref cleanup and `useSyncExternalStore` so scroll, resize,
 * focus, and per-tile `ResizeObserver` lifecycles require zero `useEffect`s.
 */
export function createMasonryViewportStore(
  overscanPx: number,
): MasonryViewportStore {
  return new MasonryViewportStoreImpl(overscanPx);
}
