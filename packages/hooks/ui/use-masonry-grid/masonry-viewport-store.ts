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
  pinnedVersion: number;
  transition: MasonryWidthTransition | null;
  viewportBottom: number;
  viewportTop: number;
  viewportWidth: number;
}

export const SERVER_VIEWPORT_SNAPSHOT: MasonryViewportSnapshot = {
  containerWidth: 0,
  focusedId: null,
  measurementVersion: 0,
  pinnedVersion: 0,
  transition: null,
  viewportBottom: 0,
  viewportTop: 0,
  viewportWidth: 0,
};

export type MasonryTileRefCallback = (
  node: HTMLDivElement | null,
) => (() => void) | undefined;

interface MasonryViewportStore {
  attachContainer: (node: HTMLDivElement) => () => void;
  getItemRef: (id: string) => MasonryTileRefCallback;
  getMeasuredHeights: (_version: number) => ReadonlyMap<string, number>;
  getPinnedKeys: (_version: number) => ReadonlySet<string>;
  getSnapshot: () => MasonryViewportSnapshot;
  pinKey: (key: string) => () => void;
  setOverscanPx: (nextOverscanPx: number) => void;
  subscribe: (listener: () => void) => () => void;
}

/**
 * Finds all scrolling ancestors (`overflow-y` / `overflow` of `auto`, `scroll`,
 * or `overlay`) from nearest to outermost. Empty when only `window` scrolls.
 */
function findScrollContainers(element: HTMLElement): HTMLElement[] {
  const containers: HTMLElement[] = [];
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
      containers.push(parent);
    }
    parent = parent.parentElement;
  }
  return containers;
}

function readViewportBounds(
  container: HTMLElement,
  scrollContainers: readonly HTMLElement[],
): { viewportBottom: number; viewportTop: number } {
  const containerRect = container.getBoundingClientRect();
  const windowHeight = window.innerHeight;
  let visibleTop = 0;
  let visibleBottom =
    windowHeight > 0 ? windowHeight : Number.POSITIVE_INFINITY;
  let hasMeasuredScrollHost = false;

  for (const host of scrollContainers) {
    const hostRect = host.getBoundingClientRect();
    if (hostRect.height > 0) {
      hasMeasuredScrollHost = true;
      visibleTop = Math.max(visibleTop, hostRect.top);
      visibleBottom = Math.min(visibleBottom, hostRect.bottom);
    }
  }

  if (!hasMeasuredScrollHost && !Number.isFinite(visibleBottom)) {
    visibleBottom = 0;
  }

  return {
    viewportBottom: Math.round(visibleBottom - containerRect.top),
    viewportTop: Math.round(visibleTop - containerRect.top),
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
    left.pinnedVersion === right.pinnedVersion &&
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
  activeWidthBuckets: ReadonlySet<number>,
): void {
  if (cache.size <= MAX_HEIGHT_CACHE_ENTRIES) {
    return;
  }
  const activeSegments = [...activeWidthBuckets].map((width) => `@${width}@`);
  for (const key of cache.keys()) {
    if (!activeSegments.some((segment) => key.includes(segment))) {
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

  // Never start or keep a sweep toward zero width: pack directly at
  // currentWidth while visible, and only fall back once currentWidth reaches 0.
  if (
    settledWidth !== null &&
    settledWidth > 0 &&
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

  if (!previousTransition || previousTransition.settledWidth <= 0) {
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
  private readonly itemRefs = new Map<string, MasonryTileRefCallback>();
  private readonly pinnedKeyCounts = new Map<string, number>();
  private pinnedKeySet: ReadonlySet<string> = new Set<string>();

  private overscanPx: number;
  private snapshot: MasonryViewportSnapshot = SERVER_VIEWPORT_SNAPSHOT;
  private container: HTMLDivElement | null = null;
  private scrollContainers: HTMLElement[] = [];
  private tileResizeObserver: ResizeObserver | null = null;
  private intersectionObserver: IntersectionObserver | null = null;
  private scrollFrameId: number | null = null;
  private isScrollFrameScheduled = false;
  private measureFrameId: number | null = null;
  private isMeasureFrameScheduled = false;
  private pinFrameId: number | null = null;
  private isPinFrameScheduled = false;
  private transitionSettleTimer: ReturnType<typeof setTimeout> | null = null;
  private hasDeferredMeasurements = false;
  private pendingContainerResize = false;
  private forceViewportEmit = false;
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

  getPinnedKeys = (): ReadonlySet<string> => this.pinnedKeySet;

  setOverscanPx = (nextOverscanPx: number): void => {
    if (nextOverscanPx === this.overscanPx) {
      return;
    }
    this.overscanPx = nextOverscanPx;
    this.forceViewportEmit = true;
    if (this.container) {
      this.attachIntersectionObserver(this.container);
      this.scheduleSync(false);
    }
  };

  pinKey = (key: string): (() => void) => {
    const previousCount = this.pinnedKeyCounts.get(key) ?? 0;
    this.pinnedKeyCounts.set(key, previousCount + 1);
    if (previousCount === 0) {
      this.pinnedKeySet = new Set(this.pinnedKeyCounts.keys());
      this.schedulePinEmit();
    }

    let released = false;
    return () => {
      if (released) {
        return;
      }
      released = true;
      const count = this.pinnedKeyCounts.get(key) ?? 0;
      if (count <= 1) {
        this.pinnedKeyCounts.delete(key);
        if (this.pinnedKeySet.has(key)) {
          this.pinnedKeySet = new Set(this.pinnedKeyCounts.keys());
          this.schedulePinEmit();
        }
      } else {
        this.pinnedKeyCounts.set(key, count - 1);
      }
    };
  };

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

  private schedulePinEmit(): void {
    if (this.isPinFrameScheduled) {
      return;
    }
    this.isPinFrameScheduled = true;
    const frameId = requestAnimationFrame(() => {
      this.isPinFrameScheduled = false;
      this.pinFrameId = null;
      this.emit({
        ...this.snapshot,
        pinnedVersion: this.snapshot.pinnedVersion + 1,
      });
    });
    if (this.isPinFrameScheduled) {
      this.pinFrameId = frameId;
    }
  }

  private recordTileHeight(
    id: string,
    node: HTMLElement,
    width: number,
    height: number,
  ): boolean {
    if (
      !Number.isFinite(width) ||
      !Number.isFinite(height) ||
      width <= 0 ||
      height <= 0
    ) {
      return false;
    }
    const aspectRatioKey = node.dataset.masonryRatioKey || 'none';
    const key = getMeasuredHeightCacheKey(id, width, aspectRatioKey);
    const cached = this.measuredHeights.get(key);
    const packedHeight = Number(node.dataset.masonryPackedHeight);
    const baseline =
      cached ??
      (Number.isFinite(packedHeight) && packedHeight > 0
        ? packedHeight
        : undefined);
    if (
      baseline !== undefined &&
      Math.abs(height - baseline) <= HEIGHT_TOLERANCE_PX
    ) {
      return false;
    }
    this.measuredHeights.set(key, height);
    // A wall holds one-column and two-column tiles at once.
    const activeWidths = new Set([Math.round(width)]);
    for (const tile of this.observedItems.keys()) {
      const tileWidth = Math.round(Number.parseFloat(tile.style.width));
      if (tileWidth > 0) {
        activeWidths.add(tileWidth);
      }
    }
    pruneMeasuredHeights(this.measuredHeights, activeWidths);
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
        if (this.recordTileHeight(id, node, width, height)) {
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
      this.scrollContainers,
    );
    const shouldForceEmit = this.forceViewportEmit;
    this.forceViewportEmit = false;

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
      !shouldForceEmit &&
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
        root: this.scrollContainers[0] ?? null,
        rootMargin: `${this.overscanPx}px 0px ${this.overscanPx}px 0px`,
        threshold: INTERSECTION_THRESHOLDS,
      },
    );
    this.intersectionObserver.observe(node);
  }

  attachContainer = (node: HTMLDivElement): (() => void) => {
    this.activeCleanup?.();
    this.container = node;
    this.scrollContainers = findScrollContainers(node);

    const handleWindowScroll = () => this.scheduleSync(false);
    const handleDocumentScroll = (event: Event) => {
      const target = event.target;
      if (
        target === document ||
        target === document.documentElement ||
        target === document.body ||
        (target instanceof Node && target.contains(node))
      ) {
        this.scheduleSync(false);
      }
    };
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
      const nextScrollContainers = findScrollContainers(node);
      const primaryChanged =
        nextScrollContainers[0] !== this.scrollContainers[0];
      this.scrollContainers = nextScrollContainers;
      if (primaryChanged) {
        this.attachIntersectionObserver(node);
      }
      this.scheduleSync(true);
    };

    document.addEventListener('scroll', handleDocumentScroll, {
      capture: true,
      passive: true,
    });
    window.addEventListener('scroll', handleWindowScroll, { passive: true });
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
      this.isPinFrameScheduled = false;
      if (this.pinFrameId !== null) {
        cancelAnimationFrame(this.pinFrameId);
        this.pinFrameId = null;
      }
      this.clearTransitionTimer();
      document.removeEventListener('scroll', handleDocumentScroll, {
        capture: true,
      });
      window.removeEventListener('scroll', handleWindowScroll);
      window.removeEventListener('resize', handleWindowResize);
      node.removeEventListener('focusin', handleFocusIn);
      node.removeEventListener('focusout', handleFocusOut);
      containerResizeObserver?.disconnect();
      this.intersectionObserver?.disconnect();
      this.intersectionObserver = null;
      this.tileResizeObserver?.disconnect();
      this.tileResizeObserver = null;
      this.observedItems.clear();
      this.itemRefs.clear();
      if (this.container === node) {
        this.container = null;
        this.scrollContainers = [];
      }
      if (this.activeCleanup === cleanup) {
        this.activeCleanup = null;
      }
    };

    this.activeCleanup = cleanup;
    return cleanup;
  };

  private observeItem(id: string, node: HTMLElement): () => void {
    this.observedItems.set(node, id);
    const { height, width } = readTileDimensions(node);
    if (this.recordTileHeight(id, node, width, height)) {
      this.scheduleMeasurementEmit();
    }
    this.ensureTileObserver()?.observe(node);

    return () => {
      this.observedItems.delete(node);
      this.tileResizeObserver?.unobserve(node);
    };
  }

  getItemRef = (id: string): MasonryTileRefCallback => {
    const existing = this.itemRefs.get(id);
    if (existing) {
      return existing;
    }

    let currentCleanup: (() => void) | null = null;
    const refCallback: MasonryTileRefCallback = (node) => {
      currentCleanup?.();
      currentCleanup = null;
      if (!node) {
        this.itemRefs.delete(id);
        return undefined;
      }
      const unobserve = this.observeItem(id, node);
      let cleaned = false;
      const cleanup = () => {
        if (cleaned) {
          return;
        }
        cleaned = true;
        if (currentCleanup === cleanup) {
          currentCleanup = null;
        }
        this.itemRefs.delete(id);
        unobserve();
      };
      currentCleanup = cleanup;
      return cleanup;
    };

    this.itemRefs.set(id, refCallback);
    return refCallback;
  };
}

/**
 * External browser-subscription store for a virtualized masonry container.
 * Uses `useSyncExternalStore` and React 18+19 compatible ref cleanup so scroll,
 * resize, focus, pinning, and tile `ResizeObserver` lifecycles need zero
 * `useEffect`s.
 */
export function createMasonryViewportStore(
  overscanPx: number,
): MasonryViewportStore {
  return new MasonryViewportStoreImpl(overscanPx);
}
