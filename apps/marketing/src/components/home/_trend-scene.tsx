'use client';

import { ButtonSize, ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import type { HomeTrendTile } from '@props/website/home.props';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { WindowFrame } from '@ui/primitives/window-frame';
import { Text } from '@ui/typography/text';
import type { HomeCopy } from '@website-src/i18n/copy/home-types';
import { ArrowUpRight, Wand2 } from 'lucide-react';
import Image from 'next/image';
import { useRef } from 'react';
import { useSceneLoop } from './_scene-loop';

const WALL_SIZE_NOTE = '+240';

/**
 * One trend, start to finish: the wall, the trend picked with its "Send
 * remix" bar, the button pressed, then the ads page with the ad it made.
 */
const PHASES = ['browse', 'select', 'press', 'ads'] as const;
const PHASE_MS: Record<(typeof PHASES)[number], number> = {
  ads: 3400,
  browse: 1100,
  press: 500,
  select: 1700,
};
const PICK_COUNT = 3;
const DURATIONS = Array.from(
  { length: PICK_COUNT * PHASES.length },
  (_, index) => PHASE_MS[PHASES[index % PHASES.length]],
);

/** The trend picked with the bar up: the wall and the button in one picture. */
const RESTING_STEP = PHASES.indexOf('select');

/** The ratios an ad runs in: a story, a feed post and a banner. */
const AD_RATIOS = [
  { className: 'aspect-[9/16]', label: '9:16' },
  { className: 'aspect-square', label: '1:1' },
  { className: 'aspect-video max-xl:hidden', label: '16:9' },
] as const;

const SCRIM_CLASS =
  'pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/80 to-transparent' /* design-system-allow-content-color -- legibility scrim over the ad picture */;
const ON_PICTURE_TEXT_CLASS =
  'text-white' /* design-system-allow-content-color -- headline over the ad picture */;

interface HomeTrendSceneProps {
  ads: HomeCopy['market']['ads'];
  adImages: readonly string[];
  copy: Pick<
    HomeCopy['market'],
    | 'adsCaption'
    | 'remixAnother'
    | 'remixedChip'
    | 'remixedFrom'
    | 'sendRemix'
    | 'trendsCaption'
    | 'trendsLabel'
  >;
  tiles: readonly HomeTrendTile[];
}

/**
 * The market section as one app window. It opens on the trends page: a wall
 * of what is working in the niche. One trend is picked, "Send remix" is
 * pressed, and the window moves to the ads page, where that trend is now an
 * ad on the brand. Three trends in turn, while the scene is on screen. A
 * visitor can press the button themselves.
 */
export default function HomeTrendScene({
  ads,
  adImages,
  copy,
  tiles,
}: HomeTrendSceneProps): React.ReactElement {
  const sceneRef = useRef<HTMLDivElement>(null);
  const { goTo, isPlaying, step } = useSceneLoop(
    sceneRef,
    DURATIONS,
    RESTING_STEP,
  );

  const pick = Math.floor(step / PHASES.length);
  const phase = PHASES[step % PHASES.length];
  const isAdsPage = phase === 'ads';
  const isBarUp = phase === 'select' || phase === 'press';
  const pickedTile = tiles.find((tile) => tile.pick === pick);
  const ad = ads[pick];
  const base = pick * PHASES.length;

  return (
    <div
      className="mt-12"
      data-page={isAdsPage ? 'ads' : 'trends'}
      data-phase={phase}
      data-state={isPlaying ? 'play' : 'static'}
      data-testid="home-trend-scene"
      ref={sceneRef}
    >
      <WindowFrame
        bodyClassName="grid p-3 sm:p-4 [&>*]:col-start-1 [&>*]:row-start-1"
        caption={isAdsPage ? copy.adsCaption : copy.trendsCaption}
        data-reveal="up"
        label={isAdsPage ? 'app.genfeed.ai / ads' : 'app.genfeed.ai / trends'}
      >
        {/* The trends page. */}
        <div
          aria-hidden={isAdsPage}
          className={cn(
            'relative flex flex-col gap-3 transition-all duration-500',
            isAdsPage
              ? 'pointer-events-none -translate-x-4 opacity-0'
              : 'translate-x-0 opacity-100',
          )}
          data-testid="home-trend-page"
          inert={isAdsPage}
        >
          <Text as="p" variant="eyebrow">
            {copy.trendsLabel}
          </Text>
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {tiles.map((tile) => {
              const isPicked = isBarUp && tile.pick === pick;
              const isDimmed = isBarUp && !isPicked;

              return (
                <li
                  className={cn(
                    'relative aspect-[4/5] overflow-hidden rounded-md bg-tertiary outline-offset-2 transition-all duration-300',
                    isPicked && 'outline outline-2 outline-foreground',
                    isDimmed && 'opacity-40',
                  )}
                  data-picked={isPicked ? 'true' : undefined}
                  data-testid="home-trend-tile"
                  key={tile.id}
                >
                  <Image
                    alt=""
                    className="object-cover"
                    fill
                    sizes="(min-width: 1024px) 16vw, (min-width: 640px) 24vw, 32vw"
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

          {/* The bar a pick brings up, the way the app shows a selection. */}
          <div
            className={cn(
              'absolute inset-x-0 bottom-3 z-10 mx-auto flex w-fit items-center gap-3 rounded-lg border border-border bg-card p-2 pr-3 shadow-lg transition-all duration-300',
              isBarUp
                ? 'translate-y-0 opacity-100'
                : 'pointer-events-none translate-y-3 opacity-0',
            )}
            data-testid="home-trend-bar"
          >
            {pickedTile ? (
              <span className="relative block aspect-[4/5] h-12 shrink-0 overflow-hidden rounded-md bg-tertiary">
                <Image
                  alt=""
                  className="object-cover"
                  fill
                  sizes="48px"
                  src={pickedTile.src}
                />
              </span>
            ) : null}
            {pickedTile ? (
              <Badge isMono variant="outline">
                {pickedTile.views}
              </Badge>
            ) : null}
            <span
              className={cn(
                'inline-flex transition-transform duration-150',
                phase === 'press' && 'scale-95',
              )}
            >
              <Button
                icon={<Wand2 aria-hidden="true" className="size-4" />}
                onClick={() => goTo(base + PHASES.indexOf('ads'))}
                size={ButtonSize.SM}
                textTransform="none"
                type="button"
                variant={ButtonVariant.DEFAULT}
                withWrapper={false}
              >
                {copy.sendRemix}
              </Button>
            </span>
          </div>
        </div>

        {/* The ads page: the trend, now an ad on the brand. */}
        <div
          aria-hidden={!isAdsPage}
          className={cn(
            'grid gap-3 transition-all duration-500 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]',
            isAdsPage
              ? 'translate-x-0 opacity-100'
              : 'pointer-events-none translate-x-4 opacity-0',
          )}
          data-testid="home-ads-page"
          inert={!isAdsPage}
        >
          <div className="relative min-h-64 overflow-hidden rounded-md bg-tertiary outline-media">
            <Image
              alt=""
              className="object-cover"
              fill
              sizes="(min-width: 1024px) 40vw, 90vw"
              src={adImages[pick] ?? ''}
            />
            <span className="absolute left-3 top-3">
              <Badge casing="normal" variant="success">
                {copy.remixedChip}
              </Badge>
            </span>
            <div className={SCRIM_CLASS} />
            <div className="absolute inset-x-3 bottom-3 flex flex-col items-start gap-2">
              <Text
                as="p"
                className={cn(
                  'text-xl font-semibold leading-tight',
                  ON_PICTURE_TEXT_CLASS,
                )}
              >
                {ad?.headline}
              </Text>
              <Badge casing="normal" variant="inverse">
                {ad?.cta}
              </Badge>
            </div>
          </div>

          <div className="flex min-w-0 flex-col gap-3">
            {pickedTile ? (
              <div className="flex items-center gap-3 rounded-md border border-border p-2">
                <span className="relative block aspect-[4/5] h-14 shrink-0 overflow-hidden rounded-md bg-tertiary">
                  <Image
                    alt=""
                    className="object-cover"
                    fill
                    sizes="56px"
                    src={pickedTile.src}
                  />
                </span>
                <span className="flex min-w-0 flex-col gap-1">
                  <Text as="span" variant="eyebrow">
                    {copy.remixedFrom}
                  </Text>
                  <span className="flex items-center gap-2">
                    <PlatformBadge
                      platform={pickedTile.platform}
                      showLabel={false}
                      size={ComponentSize.SM}
                      variant="solid"
                    />
                    <Badge isMono variant="outline">
                      {pickedTile.views}
                    </Badge>
                  </span>
                </span>
              </div>
            ) : null}

            {/* The same ad in every ratio it runs in. */}
            <div className="flex items-end gap-2">
              {AD_RATIOS.map((ratio) => (
                <div
                  className={cn(
                    'relative h-40 shrink-0 overflow-hidden rounded-md bg-tertiary outline-media sm:h-48',
                    ratio.className,
                  )}
                  key={ratio.label}
                >
                  <Image
                    alt=""
                    className="object-cover"
                    fill
                    sizes="(min-width: 1024px) 20vw, 30vw"
                    src={adImages[pick] ?? ''}
                  />
                  <span className="absolute right-1.5 top-1.5">
                    <Badge isMono variant="overlay">
                      {ratio.label}
                    </Badge>
                  </span>
                  <div className={SCRIM_CLASS} />
                  <Text
                    as="p"
                    className={cn(
                      'absolute inset-x-2 bottom-2 line-clamp-2 text-xs font-semibold leading-tight',
                      ON_PICTURE_TEXT_CLASS,
                    )}
                  >
                    {ad?.headline}
                  </Text>
                </div>
              ))}
            </div>

            {/* Every ad made so far, one more each time. */}
            <ul className="mt-auto flex items-center gap-2">
              {ads.map((item, index) => {
                const isMade = index <= pick;

                return (
                  <li
                    className={cn(
                      'relative block aspect-square h-12 shrink-0 overflow-hidden rounded-md transition-colors duration-500',
                      isMade
                        ? 'bg-tertiary'
                        : 'border border-dashed border-border',
                      index === pick &&
                        'outline outline-2 outline-offset-2 outline-foreground',
                    )}
                    data-made={isMade ? 'true' : 'false'}
                    data-testid="home-trend-ad"
                    key={item.headline}
                  >
                    {isMade ? (
                      <Image
                        alt={item.headline}
                        className="object-cover"
                        fill
                        sizes="48px"
                        src={adImages[index] ?? ''}
                      />
                    ) : null}
                  </li>
                );
              })}
            </ul>

            <div>
              <Button
                onClick={() =>
                  goTo(((pick + 1) % PICK_COUNT) * PHASES.length + RESTING_STEP)
                }
                size={ButtonSize.SM}
                textTransform="none"
                type="button"
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              >
                {copy.remixAnother}
              </Button>
            </div>
          </div>
        </div>
      </WindowFrame>
    </div>
  );
}
