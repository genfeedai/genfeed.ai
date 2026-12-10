'use client';

import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import type { HomeTrendTile } from '@props/website/home.props';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import { Badge } from '@ui/primitives/badge';
import { buttonVariants } from '@ui/primitives/button.variants';
import { WindowFrame } from '@ui/primitives/window-frame';
import { Text } from '@ui/typography/text';
import type { HomeCopy } from '@website-src/i18n/copy/home-types';
import { ArrowUpRight } from 'lucide-react';
import Image from 'next/image';
import { useEffect, useRef, useState } from 'react';

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

/** How much of the scene has to be on screen before it starts to play. */
const VISIBLE_RATIO = 0.35;

/** One trend, start to finish: picked, carried across, made into an ad, let go. */
const STEP_MS = 3400;
const PICK_TO_FLIGHT_MS = 700;
const FLIGHT_MS = 1000;
const HOLD_AFTER_LAST_MS = 3200;
const WALL_SIZE_NOTE = '+240';

interface HomeTrendSceneProps {
  ads: HomeCopy['market']['ads'];
  adImages: readonly string[];
  adsCaption: string;
  remixedChip: string;
  tiles: readonly HomeTrendTile[];
  trendsCaption: string;
  trendsLabel: string;
}

/**
 * Where the scene stands. Before the page runs any script, and for anyone who
 * asks for less motion, it is the finished picture: the three picked trends
 * outlined and the three ads they made. Playing replaces that with a loop that
 * starts empty, so the crawler and the reduced-motion reader still see the
 * whole story.
 */
interface SceneState {
  /** The pick being carried right now; -1 when none is. */
  active: number;
  /** How many of the three ads are made. */
  made: number;
  mode: 'play' | 'static';
}

const FINISHED: SceneState = { active: -1, made: 3, mode: 'static' };

function getRect(element: Element, origin: DOMRect) {
  const rect = element.getBoundingClientRect();
  return {
    height: rect.height,
    left: rect.left - origin.left,
    top: rect.top - origin.top,
    width: rect.width,
  };
}

/**
 * The market section as one picture: a wall of what is trending in the
 * niche, and the ads Genfeed makes from three of those trends. While it is on
 * screen the three picks lift out of the wall one at a time and cross to the
 * ad slot they fill.
 */
export default function HomeTrendScene({
  ads,
  adImages,
  adsCaption,
  remixedChip,
  tiles,
  trendsCaption,
  trendsLabel,
}: HomeTrendSceneProps): React.ReactElement {
  const [state, setState] = useState<SceneState>(FINISHED);
  const sceneRef = useRef<HTMLDivElement>(null);
  const tileRefs = useRef<Array<HTMLLIElement | null>>([]);
  const slotRefs = useRef<Array<HTMLDivElement | null>>([]);
  const flyerRefs = useRef<Array<HTMLDivElement | null>>([]);

  const picks = tiles.filter((tile) => tile.pick !== undefined);
  const isPlaying = state.mode === 'play';

  // use-effect-audit: ignore IntersectionObserver that plays the scene while visible
  useEffect(() => {
    const scene = sceneRef.current;
    if (!scene) return;

    if (window.matchMedia(REDUCED_MOTION_QUERY).matches) return;

    const pickCount = tiles.filter((tile) => tile.pick !== undefined).length;
    let timers: number[] = [];

    const later = (run: () => void, delay: number) => {
      timers.push(window.setTimeout(run, delay));
    };

    const fly = (pick: number) => {
      const flyer = flyerRefs.current[pick];
      const tile =
        tileRefs.current[tiles.findIndex((item) => item.pick === pick)];
      const slot = slotRefs.current[pick];
      if (!flyer || !tile || !slot || typeof flyer.animate !== 'function') {
        return;
      }
      const origin = scene.getBoundingClientRect();
      const from = getRect(tile, origin);
      const to = getRect(slot, origin);
      const px = (value: number) => `${value}px`;
      flyer.animate(
        [
          {
            height: px(from.height),
            left: px(from.left),
            opacity: 1,
            top: px(from.top),
            width: px(from.width),
          },
          {
            height: px(to.height),
            left: px(to.left),
            offset: 0.9,
            opacity: 1,
            top: px(to.top),
            width: px(to.width),
          },
          {
            height: px(to.height),
            left: px(to.left),
            opacity: 0,
            top: px(to.top),
            width: px(to.width),
          },
        ],
        {
          duration: FLIGHT_MS,
          easing: 'cubic-bezier(0.4, 0, 0.2, 1)',
          fill: 'none',
        },
      );
    };

    const play = () => {
      setState({ active: -1, made: 0, mode: 'play' });
      for (let pick = 0; pick < pickCount; pick += 1) {
        const start = 400 + pick * STEP_MS;
        later(() => setState((s) => ({ ...s, active: pick })), start);
        later(() => fly(pick), start + PICK_TO_FLIGHT_MS);
        later(
          () => setState((s) => ({ ...s, made: pick + 1 })),
          start + PICK_TO_FLIGHT_MS + FLIGHT_MS - 150,
        );
        later(
          () => setState((s) => ({ ...s, active: -1 })),
          start + STEP_MS - 400,
        );
      }
      later(play, 400 + pickCount * STEP_MS + HOLD_AFTER_LAST_MS);
    };

    const stop = () => {
      for (const timer of timers) window.clearTimeout(timer);
      timers = [];
    };

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return;
        stop();
        if (entry.isIntersecting) {
          play();
        } else {
          setState(FINISHED);
        }
      },
      { threshold: VISIBLE_RATIO },
    );
    observer.observe(scene);

    return () => {
      observer.disconnect();
      stop();
    };
  }, [tiles]);

  return (
    <div
      className="relative mt-12 grid gap-6 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]"
      data-state={state.mode}
      data-testid="home-trend-scene"
      ref={sceneRef}
    >
      <WindowFrame
        bodyClassName="flex flex-col gap-3 p-3 sm:p-4"
        caption={trendsCaption}
        data-reveal="up"
        label="app.genfeed.ai / trends"
      >
        <Text as="p" variant="eyebrow">
          {trendsLabel}
        </Text>
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {tiles.map((tile, index) => {
            const isPick = tile.pick !== undefined;
            const isActive = isPlaying && tile.pick === state.active;
            const isDimmed = isPlaying && state.active !== -1 && !isActive;
            const isOutlined = isPlaying ? isActive : isPick;

            return (
              <li
                className={cn(
                  'relative aspect-[4/5] overflow-hidden rounded-md bg-tertiary outline-offset-2 transition-all duration-500',
                  isOutlined && 'outline outline-2 outline-foreground',
                  isActive && 'scale-[1.04]',
                  isDimmed && 'opacity-50',
                )}
                data-active={isActive ? 'true' : undefined}
                data-pick={tile.pick}
                data-testid="home-trend-tile"
                key={tile.id}
                ref={(node) => {
                  tileRefs.current[index] = node;
                }}
              >
                <Image
                  alt=""
                  className="object-cover"
                  fill
                  sizes="(min-width: 1024px) 14vw, 30vw"
                  src={tile.src}
                />
                <span className="absolute left-1.5 top-1.5">
                  <PlatformBadge
                    platform={tile.platform}
                    showLabel={false}
                    size={ComponentSize.SM}
                    variant="solid"
                  />
                </span>
                <span className="absolute bottom-1.5 left-1.5">
                  <Badge isMono variant="overlay">
                    {tile.views}
                  </Badge>
                </span>
              </li>
            );
          })}
          <li
            aria-hidden="true"
            className="flex aspect-[4/5] items-center justify-center rounded-md border border-dashed border-border"
          >
            <span className="flex items-center gap-1 font-mono text-sm text-muted-foreground">
              {WALL_SIZE_NOTE}
              <ArrowUpRight className="size-3.5" />
            </span>
          </li>
        </ul>
      </WindowFrame>

      <WindowFrame
        bodyClassName="flex flex-1 flex-col p-3 sm:p-4"
        caption={adsCaption}
        className="flex flex-col [&>[data-slot=window-frame-surface]]:flex [&>[data-slot=window-frame-surface]]:flex-1 [&>[data-slot=window-frame-surface]]:flex-col"
        data-reveal="up"
        label="app.genfeed.ai / ads"
      >
        <ul className="grid flex-1 grid-rows-3 gap-2">
          {ads.map((ad, index) => {
            const isMade = state.made > index;

            return (
              <li
                className={cn(
                  'flex min-h-28 items-stretch gap-3 rounded-md border p-2 transition-colors duration-500',
                  isMade
                    ? 'border-border bg-card'
                    : 'border-dashed border-border bg-transparent',
                )}
                data-made={isMade ? 'true' : 'false'}
                data-testid="home-trend-ad"
                key={ad.headline}
              >
                <div
                  className="relative aspect-square h-full shrink-0 overflow-hidden rounded-md bg-tertiary"
                  ref={(node) => {
                    slotRefs.current[index] = node;
                  }}
                >
                  <Image
                    alt=""
                    className={cn(
                      'object-cover transition-opacity duration-500',
                      isMade ? 'opacity-100' : 'opacity-0',
                    )}
                    fill
                    sizes="144px"
                    src={adImages[index] ?? ''}
                  />
                </div>
                <div
                  className={cn(
                    'flex min-w-0 flex-1 flex-col items-start justify-center gap-2 transition-all duration-500',
                    isMade
                      ? 'translate-y-0 opacity-100'
                      : 'translate-y-2 opacity-0',
                  )}
                >
                  <Badge casing="normal" variant="success">
                    {remixedChip}
                  </Badge>
                  <Text as="p" className="leading-snug" weight="semibold">
                    {ad.headline}
                  </Text>
                  <span
                    className={buttonVariants({
                      className: 'pointer-events-none',
                      size: ButtonSize.SM,
                      variant: ButtonVariant.DEFAULT,
                    })}
                  >
                    {ad.cta}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      </WindowFrame>

      {/* One flyer per pick, parked out of sight until its turn to cross. */}
      {picks.map((tile) => (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute z-20 overflow-hidden rounded-md opacity-0 shadow-lg"
          key={tile.id}
          ref={(node) => {
            flyerRefs.current[tile.pick ?? 0] = node;
          }}
          style={{ height: 0, left: 0, top: 0, width: 0 }}
        >
          <Image
            alt=""
            className="object-cover"
            fill
            sizes="144px"
            src={tile.src}
          />
        </div>
      ))}
    </div>
  );
}
