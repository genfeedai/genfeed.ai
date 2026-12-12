import { FIRST_PAYMENT_PRICE } from '@data/first-payment';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import type {
  HomeBoardMediaProps,
  HomeBoardTextProps,
  HomeOutputAsset,
} from '@props/website/home.props';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import { Badge } from '@ui/primitives/badge';
import { buttonVariants } from '@ui/primitives/button.variants';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import {
  HOME_AD_RATIOS,
  localizeOutputAssets,
} from '@web-components/home/_assets';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import type { HOME_CAMPAIGN_EN } from '@website-src/i18n/copy/home.en';
import type { HomeCopy } from '@website-src/i18n/copy/home-types';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { Play } from 'lucide-react';
import Image from 'next/image';
import HomeBriefScene from './_brief-scene';
import DraftPreview from './_draft-preview';
import HomePriceLine from './_price-line';
import HomeStartAction from './_start-action';

/** The board draws the rail's own assets, so the two can never disagree. */
function assetFor(
  assets: readonly HomeOutputAsset[],
  format: string,
): HomeOutputAsset {
  const asset = assets.find((item) => item.format === format);
  if (!asset) throw new Error(`No homepage asset for "${format}"`);
  return asset;
}

const WAVEFORM: readonly number[] = [
  30, 55, 80, 45, 95, 60, 35, 70, 100, 50, 75, 40, 90, 65, 30, 85, 55, 95, 45,
  70, 35, 60, 80, 50, 100, 40, 65, 30, 75, 55, 90, 45,
];

/** Horizontal step between waveform bars, in viewBox units. */
const WAVEFORM_STEP = 10;
const WAVEFORM_HEIGHT = 80;
const WAVEFORM_MID = WAVEFORM_HEIGHT / 2;

/**
 * While the brief plays, each tile's content is hidden until its draft comes
 * back, one after another in reading order. At rest every tile shows.
 */
const TILE_REVEAL_CLASS = [
  '[&>li>*]:transition-opacity [&>li>*]:duration-500',
  'group-data-[phase=out]/brief:[&>li>*]:opacity-0 group-data-[phase=out]/brief:[&>li>*]:duration-300',
  'group-data-[phase=blank]/brief:[&>li>*]:opacity-0',
  'group-data-[phase=ask]/brief:[&>li>*]:opacity-0',
  'group-data-[phase=make]/brief:[&>li>*]:delay-[var(--draft-delay,0ms)]',
  '[&>li:nth-child(2)]:[--draft-delay:150ms]',
  '[&>li:nth-child(3)]:[--draft-delay:300ms]',
  '[&>li:nth-child(4)]:[--draft-delay:450ms]',
  '[&>li:nth-child(5)]:[--draft-delay:600ms]',
  '[&>li:nth-child(6)]:[--draft-delay:750ms]',
  '[&>li:nth-child(7)]:[--draft-delay:900ms]',
  '[&>li:nth-child(8)]:[--draft-delay:1050ms]',
].join(' ');

/** "Ready for review" shows once every draft is back. */
const BADGE_REVEAL_CLASS =
  'transition-opacity duration-300 group-data-[phase=out]/brief:opacity-0 group-data-[phase=blank]/brief:opacity-0 group-data-[phase=ask]/brief:opacity-0 group-data-[phase=make]/brief:opacity-0';

/** One bento tile: a flat cell of the frame, never a card inside a card. */
const TILE = 'relative overflow-hidden';

function PieceCaption({
  destination,
  isOverMedia,
  label,
}: {
  destination: string;
  isOverMedia: boolean;
  label: string;
}): React.ReactElement {
  return (
    <div className="flex flex-col gap-0.5">
      <Text
        className={
          isOverMedia
            ? 'text-white' /* design-system-allow-content-color -- caption over image */
            : undefined
        }
        size="base"
        weight="semibold"
      >
        {label}
      </Text>
      {isOverMedia ? (
        <Text
          className={
            'text-white/70' /* design-system-allow-content-color -- caption over image */
          }
          size="xs"
        >
          {destination}
        </Text>
      ) : (
        <Text color="muted" size="xs">
          {destination}
        </Text>
      )}
    </div>
  );
}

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

/**
 * The ad in the three ratios an ad account takes, side by side. Each frame
 * is as wide as its ratio needs at one shared height, so the three read as
 * one ad cut three ways. The headline sits on the two that are big enough to
 * hold it.
 */
function AdsPiece({
  prompt,
  copy,
}: {
  prompt?: string;
  copy: HomeCopy['product']['ads'];
}): React.ReactElement {
  const frame = 'relative overflow-hidden rounded-md bg-tertiary outline-media';
  const headline = (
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
        {copy.headline}
      </Text>
    </>
  );

  return (
    <GridFrameCell
      as="li"
      className={cn(TILE, 'col-span-2 flex flex-col justify-between gap-4')}
      data-reveal="scale"
      padding="sm"
    >
      <span className="absolute right-3 top-3 z-10">
        <Badge isMono variant="outline">
          <MetaLine isInline items={['9:16', '1:1', '16:9']} />
        </Badge>
      </span>
      <div className="flex items-end gap-2 pt-7">
        <div className={cn(frame, 'aspect-[9/16] h-24 sm:h-28 lg:h-36')}>
          <Image
            alt=""
            className="object-cover"
            fill
            sizes="80px"
            src={HOME_AD_RATIOS.portrait}
          />
        </div>
        <div className={cn(frame, 'aspect-square h-24 sm:h-28 lg:h-36')}>
          <Image
            alt=""
            className="object-cover"
            fill
            sizes="160px"
            src={HOME_AD_RATIOS.square}
          />
          {headline}
        </div>
        <div className={cn(frame, 'hidden aspect-video h-28 sm:block lg:h-32')}>
          <Image
            alt=""
            className="object-cover"
            fill
            sizes="280px"
            src={HOME_AD_RATIOS.landscape}
          />
          {headline}
          <span className="absolute right-2 top-2">
            <Badge casing="normal" variant="overlay">
              {copy.cta}
            </Badge>
          </span>
        </div>
      </div>
      <PieceCaption
        destination={copy.destination}
        isOverMedia={false}
        label={copy.label}
      />
      {prompt && <DraftPreview label={copy.label} prompt={prompt} />}
    </GridFrameCell>
  );
}

function MediaPiece({
  prompt,
  asset,
  className = '',
  destination,
  detail,
  isPlayable = false,
  label,
}: HomeBoardMediaProps & { prompt?: string }): React.ReactElement {
  return (
    <GridFrameCell
      as="li"
      className={cn(TILE, className)}
      data-reveal="scale"
      padding="none"
    >
      <Image
        alt={asset.alt}
        className="object-cover"
        fill
        sizes="(max-width: 1024px) 50vw, 560px"
        src={asset.poster}
      />
      <div
        className={
          'pointer-events-none absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-black/80 via-black/40 to-transparent' /* design-system-allow-content-color -- legibility scrim over image */
        }
      />
      {isPlayable ? (
        <span
          aria-hidden="true"
          className={buttonVariants({
            className:
              'pointer-events-none absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full',
            size: ButtonSize.ICON,
            variant: ButtonVariant.OVERLAY,
          })}
        >
          <Play className="size-4 fill-current" />
        </span>
      ) : null}
      {detail ? (
        <span className="absolute right-3 top-3">
          <Badge isMono variant="overlay">
            {detail}
          </Badge>
        </span>
      ) : null}
      <div className="absolute inset-x-0 bottom-0 p-4">
        <PieceCaption destination={destination} isOverMedia label={label} />
      </div>
      {prompt && (
        <DraftPreview
          label={label}
          video={isPlayable ? asset.mp4 : undefined}
          prompt={prompt}
        />
      )}
    </GridFrameCell>
  );
}

function TextPiece({
  prompt,
  children,
  className = '',
  destination,
  label,
}: HomeBoardTextProps & { prompt?: string }): React.ReactElement {
  return (
    <GridFrameCell
      as="li"
      className={cn(TILE, 'flex flex-col justify-between gap-4', className)}
      data-reveal="scale"
      padding="sm"
    >
      <div className="flex min-h-0 flex-col gap-2.5">{children}</div>
      <PieceCaption
        destination={destination}
        isOverMedia={false}
        label={label}
      />
      {prompt && <DraftPreview label={label} prompt={prompt} />}
    </GridFrameCell>
  );
}

/**
 * The voice piece drawn as a 1px trace on a centre baseline, the way an audio
 * editor shows a take, rather than as a row of filled bars.
 */
function Waveform(): React.ReactElement {
  const width = WAVEFORM.length * WAVEFORM_STEP;

  return (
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
      {WAVEFORM.map((height, index) => {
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
  );
}

/**
 * The scope of the product, shown as one campaign rather than a format list.
 *
 * A grid of format names reads as an inventory. One brief with every piece it
 * produced, each drawn in its own shape (a clip, a post, an article, an email,
 * a waveform), says the same thing as a result the reader can picture.
 */
export default function HomeProduct({
  campaign,
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
  campaign?: typeof HOME_CAMPAIGN_EN;
}): React.ReactElement {
  const { hero, product, outputs } = getHomeCopy(locale);
  const assets = localizeOutputAssets(outputs);
  const prompts = campaign?.prompts;

  return (
    <section
      id="everything"
      className={cn(
        'border-b border-border',
        campaign ? 'pt-10 pb-20 md:pt-16 md:pb-32' : 'gen-section-spacing-lg',
      )}
    >
      <div className="container mx-auto px-6">
        {campaign ? (
          <div className="flex flex-col items-center gap-6 text-center">
            <Heading as="h1" className="max-[360px]:text-3xl" size="display">
              {campaign.lead} <br />
              {campaign.outcome}
            </Heading>
            <Text as="p" className="max-w-xl text-balance" variant="lede">
              {campaign.body}
            </Text>
            <div
              data-hero-cta
              data-testid="home-hero-actions"
              className="flex flex-col items-center"
            >
              <HomeStartAction
                label={hero.start(FIRST_PAYMENT_PRICE)}
                trackingName="home_hero_click"
              />
              <HomePriceLine className="mt-3" locale={locale} />
            </div>
          </div>
        ) : (
          <div className="flex max-w-3xl flex-col gap-5" data-reveal="up">
            <Text
              as="p"
              data-testid="home-product-eyebrow"
              variant="eyebrow"
              color="gray-800"
            >
              {product.eyebrow}
            </Text>
            <Heading as="h2" data-testid="home-product-heading" size="section">
              {product.title}
            </Heading>
            <Text className="max-w-2xl" variant="lede">
              {product.body}
            </Text>
          </div>
        )}

        <HomeBriefScene playOnce={Boolean(campaign)}>
          <GridFrame
            className="mt-14"
            data-reveal="up"
            data-testid="home-product-workspace"
            showCrosshairs
          >
            <GridFrameRow>
              <GridFrameCell
                className={cn(
                  'flex flex-wrap items-center justify-between gap-3 bg-gray-100 px-5 py-4',
                  campaign && 'max-[360px]:px-3',
                )}
                padding="none"
              >
                <div className="flex min-w-0 flex-col gap-1">
                  <Text as="p" variant="eyebrow" color="gray-800">
                    {product.youAsked}
                  </Text>
                  {/* Typed in while the brief plays. */}
                  <Text
                    as="p"
                    className="max-w-[48ch] overflow-hidden whitespace-nowrap transition-[max-width,opacity] duration-[600ms] ease-linear group-data-[phase=out]/brief:opacity-0 group-data-[phase=out]/brief:duration-300 group-data-[phase=blank]/brief:max-w-0 group-data-[phase=blank]/brief:opacity-0 group-data-[phase=blank]/brief:duration-0"
                    size="sm"
                  >
                    &ldquo;{product.request}&rdquo;
                  </Text>
                </div>
                <span className={BADGE_REVEAL_CLASS}>
                  <Badge casing="normal" variant="success">
                    {product.badge}
                  </Badge>
                </span>
              </GridFrameCell>
            </GridFrameRow>

            <GridFrameRow
              as="ul"
              className={cn(
                'grid-flow-dense auto-rows-[15rem] grid-cols-2 lg:auto-rows-[17rem] lg:grid-cols-4',
                TILE_REVEAL_CLASS,
              )}
            >
              <MediaPiece
                asset={assetFor(assets, 'Short-form video')}
                className="row-span-2"
                prompt={prompts?.video}
                destination={product.video.destination}
                detail="0:24"
                isPlayable
                label={product.video.label}
              />

              <TextPiece
                prompt={prompts?.posts}
                destination={product.posts.destination}
                label={product.posts.label}
              >
                <PostDraft
                  handle={product.posts.handle}
                  name={product.posts.name}
                  platform="twitter"
                  text={product.posts.text}
                />
                <PostDraft
                  className="hidden lg:grid"
                  handle={product.posts.handle}
                  name={product.posts.name}
                  platform="linkedin"
                  text={product.posts.professionalText}
                />
              </TextPiece>

              <MediaPiece
                asset={assetFor(assets, 'Images')}
                prompt={prompts?.images}
                destination={product.images.destination}
                detail="4:5"
                label={product.images.label}
              />

              <MediaPiece
                asset={assetFor(assets, 'Presenter video')}
                className="row-span-2"
                prompt={prompts?.presenter}
                destination={product.presenter.destination}
                detail="0:38"
                isPlayable
                label={product.presenter.label}
              />

              <TextPiece
                prompt={prompts?.articles}
                destination={product.articles.destination}
                label={product.articles.label}
              >
                <Text
                  as="p"
                  className="line-clamp-3 leading-snug lg:line-clamp-2 lg:text-lg"
                  size="base"
                  weight="semibold"
                >
                  {product.articles.headline}
                </Text>
                <Text
                  as="p"
                  className="line-clamp-2 leading-5"
                  color="muted"
                  size="sm"
                >
                  {product.articles.dek}
                </Text>
                <Text as="p" variant="meta">
                  {product.articles.readTime}
                </Text>
              </TextPiece>

              <TextPiece
                prompt={prompts?.newsletters}
                destination={product.newsletters.destination}
                label={product.newsletters.label}
              >
                <div className="flex flex-col gap-0.5 border-b border-border pb-2">
                  <Text as="p" variant="eyebrow" color="gray-800">
                    {product.newsletters.subjectLabel}
                  </Text>
                  <Text as="p" size="base" weight="semibold">
                    {product.newsletters.subject}
                  </Text>
                  <Text as="p" color="muted" size="xs">
                    {product.newsletters.preview}
                  </Text>
                </div>
                <Text
                  as="p"
                  className="line-clamp-2 leading-5 max-sm:hidden"
                  size="sm"
                >
                  {product.newsletters.body}
                </Text>
                <span
                  className={buttonVariants({
                    className: 'pointer-events-none self-start',
                    size: ButtonSize.SM,
                    variant: ButtonVariant.DEFAULT,
                  })}
                >
                  {product.newsletters.cta}
                </span>
              </TextPiece>

              <AdsPiece copy={product.ads} prompt={prompts?.ads} />

              <TextPiece
                className="col-span-2"
                prompt={prompts?.voice}
                destination={product.voice.destination}
                label={product.voice.label}
              >
                <Badge className="self-start" isMono variant="outline">
                  0:52
                </Badge>
                <Waveform />
              </TextPiece>
            </GridFrameRow>
          </GridFrame>
        </HomeBriefScene>
      </div>
    </section>
  );
}
