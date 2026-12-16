'use client';

import { prefersReducedMotion } from '@genfeedai/helpers/ui/prefers-reduced-motion.helper';
import type { RefObject } from 'react';
import { useEffect, useRef } from 'react';

const TOP_PERCENT_START_PATTERN = /^top\s+(\d{1,3})%$/;

const DEFAULT_DURATION_SECONDS = 0.8;
const DEFAULT_CSS_EASING = 'cubic-bezier(0.16, 1, 0.3, 1)';
const DEFAULT_ROOT_MARGIN = '0px 0px -15% 0px';
const CLEANUP_BUFFER_MS = 100;

export interface GsapAnimation {
  /** CSS selector for elements to animate */
  selector: string;
  /** Animation properties */
  from: {
    opacity?: number;
    y?: number;
    x?: number | ((i: number) => number);
    scale?: number;
  };
  /** Duration in seconds */
  duration?: number;
  /** Stagger delay between elements */
  stagger?: number;
  /** Easing function */
  ease?: string;
  /** ScrollTrigger options - if omitted, animation plays immediately */
  scrollTrigger?: {
    trigger?: string;
    start?: string;
    /**
     * Give every matched element its own observer entry instead of one shared
     * trigger. Elements entering the viewport together stagger as a group, so
     * long lists reveal row by row as the reader scrolls.
     */
    batch?: boolean;
  };
}

interface SavedInlineStyle {
  opacity: string;
  transform: string;
  transition: string;
  willChange: string;
}

function isMountedHost(node: EventTarget | null | undefined): node is Element {
  return node instanceof Element && node.isConnected;
}

function queryMountedElements(container: Element, selector: string): Element[] {
  return Array.from(container.querySelectorAll(selector)).filter(
    (element) => element.isConnected && container.contains(element),
  );
}

function queryMountedHtmlElements(
  container: Element,
  selector: string,
): HTMLElement[] {
  return queryMountedElements(container, selector).filter(
    (element): element is HTMLElement => element instanceof HTMLElement,
  );
}

/**
 * Content the reader can already see — or has already scrolled past on an
 * anchor entry or restored scroll position — is never hidden for a reveal.
 */
function isInViewport(element: Element): boolean {
  const { bottom, top } = element.getBoundingClientRect();
  if (top < 0 && bottom <= 0) {
    return true;
  }
  return bottom > 0 && top < window.innerHeight;
}

function parseRootMargin(start?: string): string {
  const match = start?.trim().match(TOP_PERCENT_START_PATTERN);
  if (!match) {
    return DEFAULT_ROOT_MARGIN;
  }
  const viewportPercent = Math.min(100, Math.max(0, Number(match[1])));
  const bottomInset = 100 - viewportPercent;
  return `0px 0px -${bottomInset}% 0px`;
}

function buildInitialTransform(
  from: GsapAnimation['from'],
  index: number,
): string {
  const transforms: string[] = [];
  const x = typeof from.x === 'function' ? from.x(index) : (from.x ?? 0);
  const y = from.y ?? 0;

  if (x !== 0 || y !== 0) {
    transforms.push(`translate3d(${x}px, ${y}px, 0)`);
  }

  if (from.scale !== undefined && from.scale !== 1) {
    transforms.push(`scale(${from.scale})`);
  }

  return transforms.join(' ');
}

function restoreInlineStyle(
  element: HTMLElement,
  saved: SavedInlineStyle,
): void {
  element.style.opacity = saved.opacity;
  element.style.transform = saved.transform;
  element.style.transition = saved.transition;
  element.style.willChange = saved.willChange;
}

function resolveCssEasing(ease?: string): string {
  if (
    !ease ||
    ease.startsWith('power') ||
    ease.startsWith('expo') ||
    ease.startsWith('circ')
  ) {
    return DEFAULT_CSS_EASING;
  }
  return ease;
}

export interface UseGsapEntranceOptions {
  /** Array of animations to run */
  animations: GsapAnimation[];
  /** Whether to enable animations */
  enabled?: boolean;
}

/**
 * Lightweight IntersectionObserver + CSS transition scroll-reveal entrance hook.
 *
 * Replaces the former GSAP + ScrollTrigger runtime so marketing and landing
 * pages avoid downloading ~70–100 KB of animation JS while keeping the same
 * declarative preset API, reduced-motion safety, and above-the-fold protection.
 */
export function useGsapEntrance<T extends HTMLElement = HTMLDivElement>(
  options: UseGsapEntranceOptions,
): RefObject<T | null> {
  const { animations, enabled = true } = options;
  const containerRef = useRef<T | null>(null);

  // use-effect-audit: ignore observes DOM elements with IntersectionObserver and applies CSS reveal transitions
  useEffect(() => {
    const container = containerRef.current;
    if (
      !enabled ||
      !isMountedHost(container) ||
      typeof window === 'undefined' ||
      typeof IntersectionObserver === 'undefined' ||
      animations.length === 0 ||
      prefersReducedMotion()
    ) {
      return;
    }

    const observers: IntersectionObserver[] = [];
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const rafIds = new Set<number>();
    const touched = new Map<HTMLElement, SavedInlineStyle>();
    const revealed = new WeakSet<HTMLElement>();
    const transitionListeners: Array<{
      element: HTMLElement;
      handler: (event: TransitionEvent) => void;
    }> = [];

    const prepareHidden = (
      element: HTMLElement,
      from: GsapAnimation['from'],
      index: number,
    ): void => {
      if (!touched.has(element)) {
        touched.set(element, {
          opacity: element.style.opacity,
          transform: element.style.transform,
          transition: element.style.transition,
          willChange: element.style.willChange,
        });
      }

      if (from.opacity !== undefined) {
        element.style.opacity = String(from.opacity);
      }

      const initialTransform = buildInitialTransform(from, index);
      if (initialTransform) {
        element.style.transform = initialTransform;
      }

      element.style.willChange = 'opacity, transform';
    };

    const revealElements = (
      elements: HTMLElement[],
      anim: GsapAnimation,
    ): void => {
      const pending = elements.filter(
        (element) =>
          element.isConnected &&
          container.contains(element) &&
          !revealed.has(element),
      );
      if (pending.length === 0) {
        return;
      }

      const duration = anim.duration ?? DEFAULT_DURATION_SECONDS;
      const easing = resolveCssEasing(anim.ease);
      const stagger = anim.stagger ?? 0;

      pending.forEach((element, index) => {
        revealed.add(element);
        const delay = stagger * index;
        element.style.transition = `opacity ${duration}s ${easing} ${delay}s, transform ${duration}s ${easing} ${delay}s`;
        element.style.opacity = '1';
        element.style.transform = 'none';

        const saved = touched.get(element);
        if (!saved) {
          return;
        }

        let cleaned = false;
        const finish = () => {
          if (cleaned) {
            return;
          }
          cleaned = true;
          element.removeEventListener('transitionend', onTransitionEnd);
          if (element.isConnected) {
            restoreInlineStyle(element, saved);
          }
        };

        const onTransitionEnd = (event: TransitionEvent) => {
          if (event.target === element) {
            finish();
          }
        };

        element.addEventListener('transitionend', onTransitionEnd);
        transitionListeners.push({ element, handler: onTransitionEnd });

        const timer = setTimeout(
          () => {
            timers.delete(timer);
            finish();
          },
          Math.round((duration + delay) * 1000) + CLEANUP_BUFFER_MS,
        );
        timers.add(timer);
      });
    };

    const observeEach = (
      elements: HTMLElement[],
      anim: GsapAnimation,
      rootMargin: string,
    ): void => {
      const observer = new IntersectionObserver(
        (entries) => {
          const entering: HTMLElement[] = [];
          for (const entry of entries) {
            if (!entry.isIntersecting) {
              continue;
            }
            observer.unobserve(entry.target);
            if (entry.target instanceof HTMLElement) {
              entering.push(entry.target);
            }
          }
          if (entering.length > 0) {
            revealElements(entering, anim);
          }
        },
        { rootMargin, threshold: 0.01 },
      );

      observers.push(observer);
      for (const element of elements) {
        observer.observe(element);
      }
    };

    for (const anim of animations) {
      const elements = queryMountedHtmlElements(container, anim.selector);
      if (elements.length === 0) {
        continue;
      }

      const offscreen = elements.filter((element) => !isInViewport(element));
      if (offscreen.length === 0) {
        continue;
      }

      offscreen.forEach((element, index) => {
        prepareHidden(element, anim.from, index);
      });

      const { scrollTrigger } = anim;
      if (!scrollTrigger) {
        if (typeof requestAnimationFrame === 'function') {
          const id = requestAnimationFrame(() => {
            rafIds.delete(id);
            revealElements(offscreen, anim);
          });
          rafIds.add(id);
        } else {
          const timer = setTimeout(() => {
            timers.delete(timer);
            revealElements(offscreen, anim);
          }, 0);
          timers.add(timer);
        }
        continue;
      }

      const rootMargin = parseRootMargin(scrollTrigger.start);
      if (
        scrollTrigger.batch ||
        !scrollTrigger.trigger ||
        scrollTrigger.trigger === anim.selector
      ) {
        observeEach(offscreen, anim, rootMargin);
        continue;
      }

      const triggers = queryMountedHtmlElements(
        container,
        scrollTrigger.trigger,
      );
      if (triggers.length === 0) {
        observeEach(offscreen, anim, rootMargin);
        continue;
      }

      const grouped = new Map<HTMLElement, HTMLElement[]>();
      const ungrouped: HTMLElement[] = [];

      for (const element of offscreen) {
        const owner = triggers.find((trigger) => trigger.contains(element));
        if (owner) {
          const list = grouped.get(owner) ?? [];
          list.push(element);
          grouped.set(owner, list);
        } else {
          ungrouped.push(element);
        }
      }

      if (grouped.size > 0) {
        const triggerObserver = new IntersectionObserver(
          (entries) => {
            for (const entry of entries) {
              if (!entry.isIntersecting) {
                continue;
              }
              triggerObserver.unobserve(entry.target);
              if (entry.target instanceof HTMLElement) {
                const targets = grouped.get(entry.target);
                if (targets) {
                  revealElements(targets, anim);
                }
              }
            }
          },
          { rootMargin, threshold: 0.01 },
        );
        observers.push(triggerObserver);
        for (const trigger of grouped.keys()) {
          triggerObserver.observe(trigger);
        }
      }

      if (ungrouped.length > 0) {
        observeEach(ungrouped, anim, rootMargin);
      }
    }

    return () => {
      for (const observer of observers) {
        observer.disconnect();
      }
      for (const timer of timers) {
        clearTimeout(timer);
      }
      timers.clear();
      for (const rafId of rafIds) {
        cancelAnimationFrame(rafId);
      }
      rafIds.clear();
      for (const { element, handler } of transitionListeners) {
        element.removeEventListener('transitionend', handler);
      }
      for (const [element, saved] of touched.entries()) {
        if (element.isConnected) {
          restoreInlineStyle(element, saved);
        }
      }
      touched.clear();
    };
  }, [animations, enabled]);

  return containerRef;
}

/**
 * Preset animation configurations for common patterns
 */
export const gsapPresets = {
  /** Alternating left/right entrance */
  alternateSlide: (selector: string, trigger: string): GsapAnimation => ({
    duration: 0.8,
    from: { opacity: 0, x: (i: number) => (i % 2 === 0 ? -30 : 30) },
    scrollTrigger: { start: 'top 80%', trigger },
    selector,
    stagger: 0.2,
  }),
  /** Fade in from bottom */
  fadeUp: (selector: string, scrollTrigger?: string): GsapAnimation => ({
    duration: 1,
    from: { opacity: 0, y: 30 },
    scrollTrigger: scrollTrigger ? { trigger: scrollTrigger } : undefined,
    selector,
  }),

  /** Scale in effect */
  scaleIn: (selector: string, scrollTrigger?: string): GsapAnimation => ({
    duration: 1,
    from: { opacity: 0, scale: 0.95 },
    scrollTrigger: scrollTrigger ? { trigger: scrollTrigger } : undefined,
    selector,
  }),

  /** Each element fades up on its own trigger; rows entering together stagger */
  revealEach: (selector: string): GsapAnimation => ({
    duration: 0.9,
    from: { opacity: 0, y: 32 },
    scrollTrigger: { batch: true, start: 'top 88%' },
    selector,
    stagger: 0.12,
  }),

  /** Each element scales in on its own trigger; rows entering together stagger */
  scaleEach: (selector: string): GsapAnimation => ({
    duration: 0.8,
    from: { opacity: 0, scale: 0.94 },
    scrollTrigger: { batch: true, start: 'top 88%' },
    selector,
    stagger: 0.08,
  }),

  /** Staggered cards entrance */
  staggerCards: (selector: string, trigger: string): GsapAnimation => ({
    duration: 0.6,
    from: { opacity: 0, y: 40 },
    scrollTrigger: { start: 'top 85%', trigger },
    selector,
    stagger: 0.1,
  }),
};
