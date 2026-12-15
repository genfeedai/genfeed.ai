import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { Badge } from '@ui/primitives/badge';
import { buttonVariants } from '@ui/primitives/button.variants';
import { Text } from '@ui/typography/text';
import type { HOME_AD_RATIOS } from '@web-components/home/_assets';
import type { HomeCopy } from '@website-src/i18n/copy/home-types';
import Image from 'next/image';

type ProductCopy = HomeCopy['product'];

/** One draft post as the editor shows it: who writes it, where it goes, the words. */
function PostDraft({
  className,
  handle,
  name,
  platform,
  text,
}: {
  className?: string;
  handle: string;
  name: string;
  platform: string;
  text: string;
}): React.ReactElement {
  return (
    <div
      className={cn(
        'grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-2.5 gap-y-0.5',
        className,
      )}
    >
      <span className="row-span-2">
        <ConnectedAccountAvatar
          account={{ handle, name, platform }}
          isDecorative
          size="sm"
        />
      </span>
      <span className="flex min-w-0 items-baseline gap-1.5">
        <Text as="span" className="truncate" size="xs" weight="semibold">
          {name}
        </Text>
        {/* A phone tile is too narrow for both: the name wins. */}
        <Text
          as="span"
          className="hidden truncate sm:inline"
          color="muted"
          size="xs"
        >
          {handle}
        </Text>
      </span>
      <Text as="p" className="line-clamp-3 leading-5 lg:line-clamp-2" size="sm">
        {text}
      </Text>
    </div>
  );
}

export function PostsDraft({
  handle,
  name,
  professionalText,
  text,
}: Pick<
  ProductCopy['posts'],
  'handle' | 'name' | 'professionalText' | 'text'
>): React.ReactElement {
  return (
    <>
      <PostDraft handle={handle} name={name} platform="twitter" text={text} />
      <PostDraft
        className="hidden lg:grid"
        handle={handle}
        name={name}
        platform="linkedin"
        text={professionalText}
      />
    </>
  );
}

export function ArticleDraft({
  dek,
  headline,
  readTime,
}: Pick<
  ProductCopy['articles'],
  'dek' | 'headline' | 'readTime'
>): React.ReactElement {
  return (
    <>
      <Text
        as="p"
        className="line-clamp-3 leading-snug lg:line-clamp-2 lg:text-lg"
        size="base"
        weight="semibold"
      >
        {headline}
      </Text>
      <Text as="p" className="line-clamp-2 leading-5" color="muted" size="sm">
        {dek}
      </Text>
      <Text as="p" variant="meta">
        {readTime}
      </Text>
    </>
  );
}

export function NewsletterDraft({
  body,
  cta,
  preview,
  subject,
  subjectLabel,
}: Pick<
  ProductCopy['newsletters'],
  'body' | 'cta' | 'preview' | 'subject' | 'subjectLabel'
>): React.ReactElement {
  return (
    <>
      <div className="flex flex-col gap-0.5 border-b border-border pb-2">
        <Text as="p" variant="eyebrow" color="gray-800">
          {subjectLabel}
        </Text>
        <Text as="p" size="base" weight="semibold">
          {subject}
        </Text>
        <Text as="p" color="muted" size="xs">
          {preview}
        </Text>
      </div>
      <Text as="p" className="line-clamp-2 leading-5 max-sm:hidden" size="sm">
        {body}
      </Text>
      <span
        className={buttonVariants({
          className: 'pointer-events-none self-start',
          size: ButtonSize.SM,
          variant: ButtonVariant.DEFAULT,
        })}
      >
        {cta}
      </span>
    </>
  );
}

/**
 * The ad in the three ratios an ad account takes, side by side. Each frame
 * is as wide as its ratio needs at one shared height, so the three read as
 * one ad cut three ways. The headline sits on the two that are big enough to
 * hold it.
 */
export function AdsDraft({
  cta,
  headline,
  images,
}: Pick<ProductCopy['ads'], 'cta' | 'headline'> & {
  images: Record<keyof typeof HOME_AD_RATIOS, string>;
}): React.ReactElement {
  const frame = 'relative overflow-hidden rounded-md bg-tertiary outline-media';
  const words = (
    <>
      <div
        className={
          'pointer-events-none absolute inset-x-0 bottom-0 h-2/3 bg-gradient-to-t from-black/80 to-transparent' /* design-system-allow-content-color -- legibility scrim over image */
        }
      />
      <Text
        as="p"
        className={
          'absolute inset-x-2 bottom-2 line-clamp-2 text-xs font-semibold leading-tight text-white' /* design-system-allow-content-color -- headline over ad image */
        }
      >
        {headline}
      </Text>
    </>
  );

  return (
    <div className="flex items-end gap-2">
      <div className={cn(frame, 'aspect-[9/16] h-24 sm:h-28 lg:h-36')}>
        <Image
          alt=""
          className="object-cover"
          fill
          sizes="80px"
          src={images.portrait}
        />
      </div>
      <div className={cn(frame, 'aspect-square h-24 sm:h-28 lg:h-36')}>
        <Image
          alt=""
          className="object-cover"
          fill
          sizes="160px"
          src={images.square}
        />
        {words}
      </div>
      <div className={cn(frame, 'hidden aspect-video h-28 sm:block lg:h-32')}>
        <Image
          alt=""
          className="object-cover"
          fill
          sizes="280px"
          src={images.landscape}
        />
        {words}
        <span className="absolute right-2 top-2">
          <Badge casing="normal" variant="overlay">
            {cta}
          </Badge>
        </span>
      </div>
    </div>
  );
}

const WAVEFORM: readonly number[] = [
  30, 55, 80, 45, 95, 60, 35, 70, 100, 50, 75, 40, 90, 65, 30, 85, 55, 95, 45,
  70, 35, 60, 80, 50, 100, 40, 65, 30, 75, 55, 90, 45,
];
const OPENING_WAVEFORM: readonly number[] = [
  65, 90, 40, 70, 35, 85, 100, 55, 30, 60, 95, 75, 45, 80, 50, 35, 70, 100, 60,
  40, 90, 55, 30, 75, 95, 50, 85, 40, 65, 35, 80, 60,
];

/** Horizontal step between waveform bars, in viewBox units. */
const WAVEFORM_STEP = 10;
const WAVEFORM_HEIGHT = 80;
const WAVEFORM_MID = WAVEFORM_HEIGHT / 2;

/**
 * The voice piece drawn as a 1px trace on a centre baseline, the way an audio
 * editor shows a take, rather than as a row of filled bars.
 */
export function VoiceDraft({
  isOpening = false,
}: {
  isOpening?: boolean;
}): React.ReactElement {
  const bars = isOpening ? OPENING_WAVEFORM : WAVEFORM;
  const width = bars.length * WAVEFORM_STEP;

  return (
    <>
      <Badge className="self-start" isMono variant="outline">
        {isOpening ? '0:41' : '0:52'}
      </Badge>
      <svg
        aria-hidden="true"
        className="h-20 w-full"
        fill="none"
        focusable="false"
        preserveAspectRatio="none"
        viewBox={`0 0 ${width} ${WAVEFORM_HEIGHT}`}
      >
        <line
          className="stroke-border-strong"
          strokeWidth={1}
          vectorEffect="non-scaling-stroke"
          x1={0}
          x2={width}
          y1={WAVEFORM_MID}
          y2={WAVEFORM_MID}
        />
        {bars.map((height, index) => {
          const x = index * WAVEFORM_STEP + WAVEFORM_STEP / 2;
          const reach = (height / 100) * (WAVEFORM_MID - 4);

          return (
            <line
              className="stroke-foreground"
              // biome-ignore lint/suspicious/noArrayIndexKey: a fixed decorative waveform
              key={index}
              strokeLinecap="round"
              strokeWidth={1}
              vectorEffect="non-scaling-stroke"
              x1={x}
              x2={x}
              y1={WAVEFORM_MID - reach}
              y2={WAVEFORM_MID + reach}
            />
          );
        })}
      </svg>
    </>
  );
}
