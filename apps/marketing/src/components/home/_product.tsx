import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import type {
  HomeBoardMediaProps,
  HomeBoardTextProps,
  HomeOutputAsset,
} from '@props/website/home.props';
import { Badge } from '@ui/primitives/badge';
import { buttonVariants } from '@ui/primitives/button.variants';
import {
  GridFrame,
  GridFrameCell,
  GridFrameRow,
} from '@ui/primitives/grid-frame';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { localizeOutputAssets } from '@web-components/home/_assets';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { Play } from 'lucide-react';
import Image from 'next/image';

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

function MediaPiece({
  asset,
  className = '',
  destination,
  detail,
  isPlayable = false,
  label,
}: HomeBoardMediaProps): React.ReactElement {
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
    </GridFrameCell>
  );
}

function TextPiece({
  children,
  className = '',
  destination,
  label,
}: HomeBoardTextProps): React.ReactElement {
  return (
    <GridFrameCell
      as="li"
      className={cn(TILE, 'flex flex-col justify-between gap-4', className)}
      data-reveal="scale"
      padding="sm"
    >
      <div aria-hidden="true" className="flex min-h-0 flex-col gap-2.5">
        {children}
      </div>
      <PieceCaption
        destination={destination}
        isOverMedia={false}
        label={label}
      />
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
  locale = DEFAULT_MARKETING_LOCALE,
}: {
  locale?: MarketingLocale;
}): React.ReactElement {
  const { product } = getHomeCopy(locale);
  const assets = localizeOutputAssets(getHomeCopy(locale).outputs);

  return (
    <section
      id="everything"
      className="gen-section-spacing-lg border-b border-border"
    >
      <div className="container mx-auto px-6">
        <div className="flex max-w-3xl flex-col gap-5" data-reveal="up">
          <Text as="p" data-testid="home-product-eyebrow" variant="eyebrow">
            {product.eyebrow}
          </Text>
          <Heading as="h2" data-testid="home-product-heading" size="section">
            {product.title}
          </Heading>
          <Text className="max-w-2xl" variant="lede">
            {product.body}
          </Text>
        </div>

        <GridFrame
          className="mt-14"
          data-reveal="up"
          data-testid="home-product-workspace"
          showCrosshairs
        >
          <GridFrameRow>
            <GridFrameCell
              className="flex flex-wrap items-center justify-between gap-3 bg-gray-100 px-5 py-4"
              padding="none"
            >
              <div className="flex min-w-0 flex-col gap-1">
                <Text as="p" variant="eyebrow">
                  {product.youAsked}
                </Text>
                <Text as="p" size="sm">
                  &ldquo;{product.request}&rdquo;
                </Text>
              </div>
              <Badge casing="normal" variant="success">
                {product.badge}
              </Badge>
            </GridFrameCell>
          </GridFrameRow>

          <GridFrameRow
            as="ul"
            className="grid-flow-dense auto-rows-[13rem] grid-cols-2 lg:auto-rows-[15rem] lg:grid-cols-4"
          >
            <MediaPiece
              asset={assetFor(assets, 'Short-form video')}
              className="row-span-2"
              destination={product.video.destination}
              detail="0:24"
              isPlayable
              label={product.video.label}
            />

            <TextPiece
              destination={product.posts.destination}
              label={product.posts.label}
            >
              <Badge
                casing="normal"
                className="self-start"
                isMono
                variant="outline"
              >
                @genfeed
              </Badge>
              <Text as="p" className="line-clamp-4 leading-6" size="sm">
                {product.posts.text}
              </Text>
            </TextPiece>

            <MediaPiece
              asset={assetFor(assets, 'Images')}
              destination={product.images.destination}
              detail="4:5"
              label={product.images.label}
            />

            <MediaPiece
              asset={assetFor(assets, 'Presenter video')}
              className="row-span-2"
              destination={product.presenter.destination}
              detail="0:38"
              isPlayable
              label={product.presenter.label}
            />

            <TextPiece
              destination={product.articles.destination}
              label={product.articles.label}
            >
              <div className="flex items-baseline gap-2 border-b border-border pb-3">
                <Text className="font-mono" color="muted" size="sm">
                  #
                </Text>
                <Text
                  as="p"
                  className="line-clamp-3 leading-snug"
                  size="base"
                  weight="semibold"
                >
                  {product.articles.headline}
                </Text>
              </div>
            </TextPiece>

            <TextPiece
              destination={product.newsletters.destination}
              label={product.newsletters.label}
            >
              <div className="flex flex-col gap-1 border-b border-border pb-3">
                <Text as="p" variant="eyebrow">
                  {product.newsletters.subjectLabel}
                </Text>
                <Text as="p" size="sm" weight="semibold">
                  {product.newsletters.subject}
                </Text>
              </div>
            </TextPiece>

            <MediaPiece
              asset={assetFor(assets, 'Ads')}
              className="col-span-2"
              destination={product.ads.destination}
              detail="9:16 · 1:1 · 16:9"
              label={product.ads.label}
            />

            <TextPiece
              className="col-span-2"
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
      </div>
    </section>
  );
}
