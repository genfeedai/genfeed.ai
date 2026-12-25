'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { WindowFrame } from '@ui/primitives/window-frame';
import { Text } from '@ui/typography/text';
import type { HomeCopy } from '@website-src/i18n/copy/home-types';
import { CalendarClock, Send } from 'lucide-react';
import Image from 'next/image';
import { useSceneLoop } from './_scene-loop';

/** Every channel the post goes out on, in the order they go live. */
const CHANNELS = [
  { label: 'Instagram', platform: 'instagram' },
  { label: 'X', platform: 'twitter' },
  { label: 'LinkedIn', platform: 'linkedin' },
  { label: 'Threads', platform: 'threads' },
  { label: 'TikTok', platform: 'tiktok' },
] as const;

/**
 * The post from draft to everywhere: the draft, a time picked, "Schedule"
 * pressed, scheduled, then live on one channel after the other.
 */
const PHASES = [
  'draft',
  'when',
  'press',
  'scheduled',
  ...CHANNELS.map((_, index) => `live-${index}` as const),
  'published',
] as const;
type Phase = (typeof PHASES)[number];
const DURATIONS = PHASES.map((phase) => {
  if (phase.startsWith('live-')) return 380;
  switch (phase) {
    case 'draft':
      return 1500;
    case 'when':
      return 1300;
    case 'press':
      return 450;
    case 'scheduled':
      return 1700;
    default:
      return 3200;
  }
});
const RESTING_STEP = PHASES.indexOf('published');
const SCHEDULED_STEP = PHASES.indexOf('scheduled');

interface HomePublishSceneProps {
  /** The brand's picture on its accounts. */
  avatar: string;
  copy: HomeCopy['loop']['scene'];
  image: string;
  post: Pick<HomeCopy['product']['posts'], 'handle' | 'name' | 'text'>;
}

/**
 * Scheduling as one app window that plays while it is on screen: a post
 * written on the brand, a time picked, "Schedule" pressed, then the post goes
 * live on every connected channel in turn. At rest it is the finished
 * picture, published everywhere; a visitor can press the button themselves.
 */
export default function HomePublishScene({
  avatar,
  copy,
  image,
  post,
}: HomePublishSceneProps): React.ReactElement {
  const { goTo, isPlaying, sceneRef, step } = useSceneLoop(
    DURATIONS,
    RESTING_STEP,
  );
  const phase: Phase = PHASES[step] ?? 'published';
  const isWhenPicked = step >= PHASES.indexOf('when');
  const isScheduled = step >= SCHEDULED_STEP;
  const isPublished = phase === 'published';
  const liveCount = isPublished
    ? CHANNELS.length
    : Math.max(0, step - SCHEDULED_STEP);

  const status = isPublished
    ? { label: copy.states.published, variant: 'success' as const }
    : isScheduled
      ? { label: copy.states.scheduled, variant: 'warning' as const }
      : { label: copy.states.draft, variant: 'outline' as const };
  const caption = isPublished
    ? copy.captions.published
    : isScheduled
      ? copy.captions.scheduled
      : copy.captions.draft;

  return (
    <div
      className="mt-12"
      data-phase={phase}
      data-state={isPlaying ? 'play' : 'static'}
      data-testid="home-publish-scene"
      ref={sceneRef}
    >
      <WindowFrame
        bodyClassName="grid gap-3 p-3 sm:p-4 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]"
        caption={caption}
        data-reveal="up"
        label="app.genfeed.ai / posts"
        trailing={
          <Badge casing="normal" variant={status.variant}>
            {status.label}
          </Badge>
        }
      >
        {/* The post, written on the brand. */}
        <div className="grid gap-4 p-1 sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-6">
          <div className="flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <ConnectedAccountAvatar
                account={{
                  avatarUrl: avatar,
                  handle: post.handle,
                  name: post.name,
                  platform: CHANNELS[0].platform,
                }}
                hasBadge={false}
                isDecorative
              />
              <span className="flex min-w-0 flex-col">
                <Text as="span" size="sm" weight="semibold">
                  {post.name}
                </Text>
                <Text as="span" color="muted" size="xs">
                  {post.handle}
                </Text>
              </span>
            </div>
            <Text as="p" className="text-pretty text-lg leading-7">
              {post.text}
            </Text>
          </div>
          {/* Shown whole, in the 4:5 it was made in. */}
          <div className="relative aspect-[4/5] w-full overflow-hidden rounded-md bg-tertiary outline-media sm:w-64 lg:w-60 xl:w-72">
            <Image
              alt=""
              className="object-cover"
              data-testid="home-publish-image"
              fill
              sizes="(min-width: 640px) 288px, 90vw"
              src={image}
            />
          </div>
        </div>

        {/* When and where it goes. */}
        <div className="flex flex-col gap-4 border-t border-border pt-4 lg:border-l lg:border-t-0 lg:pl-4 lg:pt-1">
          <div className="flex flex-col gap-2">
            <Text as="p" variant="eyebrow" color="gray-800">
              {copy.when}
            </Text>
            <span className="flex items-center gap-1.5">
              <Badge
                casing="normal"
                variant={isWhenPicked ? 'outline' : 'inverse'}
              >
                {copy.now}
              </Badge>
              <Badge
                casing="normal"
                variant={isWhenPicked ? 'inverse' : 'outline'}
              >
                {copy.later}
              </Badge>
            </span>
            <span
              className={cn(
                'flex items-center gap-2 transition-all duration-300',
                isWhenPicked
                  ? 'translate-y-0 opacity-100'
                  : 'translate-y-1 opacity-0',
              )}
            >
              <CalendarClock
                aria-hidden="true"
                className="size-4 text-muted-foreground"
              />
              <Text as="span" size="sm">
                {copy.scheduledFor}
              </Text>
            </span>
          </div>

          <div className="flex flex-col gap-2">
            <Text as="p" variant="eyebrow" color="gray-800">
              {copy.channels}
            </Text>
            <ul className="flex flex-col">
              {CHANNELS.map((channel, index) => {
                const isLive = index < liveCount;
                return (
                  <li
                    className="flex items-center justify-between gap-3 border-t border-border py-2"
                    data-live={isLive ? 'true' : 'false'}
                    data-testid="home-publish-channel"
                    key={channel.platform}
                  >
                    <span className="flex items-center gap-2.5">
                      <ConnectedAccountAvatar
                        account={{
                          avatarUrl: avatar,
                          handle: post.handle,
                          name: post.name,
                          platform: channel.platform,
                        }}
                        isDecorative
                        size="sm"
                      />
                      <Text as="span" size="sm">
                        {channel.label}
                      </Text>
                    </span>
                    <Badge
                      casing="normal"
                      variant={
                        isLive ? 'success' : isScheduled ? 'warning' : 'outline'
                      }
                    >
                      {isLive
                        ? copy.states.published
                        : isScheduled
                          ? copy.states.scheduled
                          : copy.states.ready}
                    </Badge>
                  </li>
                );
              })}
            </ul>
          </div>

          <span
            className={cn(
              'mt-auto inline-flex transition-transform duration-150',
              phase === 'press' && 'scale-95',
            )}
          >
            {/* Keyed so each swap mounts a new button. Reusing one inserts the icon
                before its label, which throws once a browser has translated it. */}
            {isPublished ? (
              <Button
                key="again"
                onClick={() => goTo(0)}
                size={ButtonSize.SM}
                textTransform="none"
                type="button"
                variant={ButtonVariant.SECONDARY}
                withWrapper={false}
              >
                {copy.again}
              </Button>
            ) : (
              <Button
                icon={<Send aria-hidden="true" className="size-4" />}
                isDisabled={isScheduled}
                key="schedule"
                onClick={() => goTo(isPlaying ? SCHEDULED_STEP : RESTING_STEP)}
                size={ButtonSize.SM}
                textTransform="none"
                type="button"
                variant={ButtonVariant.DEFAULT}
                withWrapper={false}
              >
                {copy.schedule}
              </Button>
            )}
          </span>
        </div>
      </WindowFrame>
    </div>
  );
}
