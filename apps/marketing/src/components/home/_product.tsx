import { GENFEED_PUBLIC_MCP_URL } from '@data/agent-clients.data';
import { FIRST_PAYMENT_PRICE } from '@data/first-payment';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers';
import { buildConnectOnboardingPrompt } from '@genfeedai/helpers/integrations/connect-genfeed.helper';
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
import Spinner from '@ui/primitives/spinner';
import { Heading } from '@ui/typography/heading';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import {
  HOME_AD_RATIOS,
  HOME_OPENING_CAMPAIGN,
  localizeOutputAssets,
} from '@web-components/home/_assets';
import { getHomeCopy } from '@website-src/i18n/copy/home';
import type { HOME_CAMPAIGN_EN } from '@website-src/i18n/copy/home.en';
import {
  DEFAULT_MARKETING_LOCALE,
  type MarketingLocale,
} from '@website-src/i18n/locale-codes';
import { ArrowUp, Play } from 'lucide-react';
import Image from 'next/image';
import {
  AdsDraft,
  ArticleDraft,
  NewsletterDraft,
  PostsDraft,
  VoiceDraft,
} from './_board-drafts';
import HomeBriefScene from './_brief-scene';
import HomeCopyPromptAction from './_copy-prompt-action';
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

/**
 * Each tile stacks both campaigns. While the second is made, its draft fades in
 * over the first, one tile after another in reading order, and the first goes
 * only once it is covered, so no tile is ever empty.
 */
const STAGGER_CLASS = [
  '[&>li:nth-child(2)]:[--draft-delay:150ms]',
  '[&>li:nth-child(3)]:[--draft-delay:300ms]',
  '[&>li:nth-child(4)]:[--draft-delay:450ms]',
  '[&>li:nth-child(5)]:[--draft-delay:600ms]',
  '[&>li:nth-child(6)]:[--draft-delay:750ms]',
  '[&>li:nth-child(7)]:[--draft-delay:900ms]',
  '[&>li:nth-child(8)]:[--draft-delay:1050ms]',
].join(' ');
const FIRST_DRAFT_CLASS = [
  'group-data-[phase=make]/brief:invisible group-data-[phase=done]/brief:invisible',
  'group-data-[phase=make]/brief:[transition:visibility_0s_calc(var(--draft-delay,0ms)+500ms)]',
].join(' ');
const NEXT_DRAFT_CLASS = [
  'invisible opacity-0',
  'group-data-[phase=make]/brief:visible group-data-[phase=make]/brief:opacity-100',
  'group-data-[phase=done]/brief:visible group-data-[phase=done]/brief:opacity-100',
  'group-data-[phase=make]/brief:[transition:opacity_500ms_ease-out_var(--draft-delay,0ms),visibility_0s_var(--draft-delay,0ms)]',
].join(' ');

/**
 * The old request goes at once; the new one is typed in its place. A phone is
 * too narrow for one line, so there it appears whole and wraps.
 */
const FIRST_REQUEST_CLASS =
  'group-data-[phase=ask]/brief:invisible group-data-[phase=send]/brief:invisible group-data-[phase=make]/brief:invisible group-data-[phase=done]/brief:invisible';
const NEXT_REQUEST_CLASS =
  'group-data-[phase=first]/brief:invisible sm:max-w-[60ch] sm:overflow-hidden sm:whitespace-nowrap sm:transition-[max-width] sm:duration-1000 sm:ease-linear sm:group-data-[phase=first]/brief:max-w-0';

/** "Ready for review" makes way for the send button while a request is open. */
const READY_CLASS =
  'transition-opacity duration-300 group-data-[phase=ask]/brief:opacity-0 group-data-[phase=send]/brief:opacity-0 group-data-[phase=make]/brief:opacity-0';
const SEND_CLASS =
  'opacity-0 transition-[opacity,scale] duration-200 group-data-[phase=ask]/brief:opacity-100 group-data-[phase=send]/brief:scale-90 group-data-[phase=send]/brief:opacity-100';
const WORKING_CLASS =
  'opacity-0 transition-opacity duration-200 group-data-[phase=make]/brief:opacity-100';

/** One bento tile: a flat cell of the frame, never a card inside a card. */
const TILE = 'relative overflow-hidden';

/** The example prompt behind a tile, for each campaign. */
type DraftPrompts = { finished: string; opening: string };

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

/** The opening campaign's draft with the finished one on top of it. */
function DraftStack({
  children,
  opening,
}: {
  children: React.ReactNode;
  opening: React.ReactNode;
}): React.ReactElement {
  const layer = 'flex min-w-0 flex-col gap-2.5 [grid-area:1/1]';

  return (
    <div className="grid min-h-0 grid-cols-1">
      <div className={cn(layer, FIRST_DRAFT_CLASS)} data-draft="first">
        {opening}
      </div>
      <div
        className={cn(layer, 'bg-background', NEXT_DRAFT_CLASS)}
        data-draft="next"
      >
        {children}
      </div>
    </div>
  );
}

function MediaPiece({
  opening,
  prompts,
  asset,
  className = '',
  destination,
  detail,
  isPlayable = false,
  label,
}: HomeBoardMediaProps & {
  opening: { alt: string; className?: string; src: string };
  prompts?: DraftPrompts;
}): React.ReactElement {
  return (
    <GridFrameCell as="li" className={cn(TILE, className)} padding="none">
      <Image
        alt={opening.alt}
        className={cn('object-cover', opening.className, FIRST_DRAFT_CLASS)}
        data-draft="first"
        fill
        sizes="(max-width: 1024px) 50vw, 560px"
        src={opening.src}
      />
      <Image
        alt={asset.alt}
        className={cn('object-cover', NEXT_DRAFT_CLASS)}
        data-draft="next"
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
      {prompts && (
        <DraftPreview
          label={label}
          openingPrompt={prompts.opening}
          prompt={prompts.finished}
          video={isPlayable ? asset.mp4 : undefined}
        />
      )}
    </GridFrameCell>
  );
}

function TextPiece({
  badge,
  children,
  className = '',
  destination,
  label,
  opening,
  prompts,
}: HomeBoardTextProps & {
  badge?: React.ReactNode;
  opening: React.ReactNode;
  prompts?: DraftPrompts;
}): React.ReactElement {
  return (
    <GridFrameCell
      as="li"
      className={cn(TILE, 'flex flex-col justify-between gap-4', className)}
      padding="sm"
    >
      {badge && <span className="absolute right-3 top-3 z-10">{badge}</span>}
      <DraftStack opening={opening}>{children}</DraftStack>
      <PieceCaption
        destination={destination}
        isOverMedia={false}
        label={label}
      />
      {prompts && (
        <DraftPreview
          label={label}
          openingPrompt={prompts.opening}
          prompt={prompts.finished}
        />
      )}
    </GridFrameCell>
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
  const { opening } = product;
  const promptsFor = (
    piece: keyof (typeof HOME_CAMPAIGN_EN)['prompts'],
  ): DraftPrompts | undefined =>
    campaign && {
      finished: campaign.prompts[piece],
      opening: campaign.openingPrompts[piece],
    };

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
              <div className="flex flex-wrap items-center justify-center gap-3">
                <HomeStartAction
                  label={hero.start(FIRST_PAYMENT_PRICE)}
                  trackingName="home_hero_click"
                />
                <HomeCopyPromptAction
                  copy={hero.copyPrompt}
                  prompt={buildConnectOnboardingPrompt(GENFEED_PUBLIC_MCP_URL)}
                  trackingName="home_hero_copy_prompt"
                />
              </div>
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

        <HomeBriefScene>
          <GridFrame
            className="mt-14"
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
                  <div className="grid [&>*]:[grid-area:1/1]">
                    <Text
                      as="p"
                      className={FIRST_REQUEST_CLASS}
                      data-draft="first"
                      size="sm"
                    >
                      &ldquo;{opening.request}&rdquo;
                    </Text>
                    <Text
                      as="p"
                      className={NEXT_REQUEST_CLASS}
                      data-draft="next"
                      size="sm"
                    >
                      &ldquo;{product.request}&rdquo;
                    </Text>
                  </div>
                </div>
                <div className="grid items-center justify-items-start sm:justify-items-end [&>*]:[grid-area:1/1]">
                  <span className={READY_CLASS}>
                    <Badge casing="normal" variant="success">
                      {product.badge}
                    </Badge>
                  </span>
                  <span
                    aria-hidden="true"
                    className={buttonVariants({
                      className: cn(
                        'pointer-events-none size-8 rounded-full',
                        SEND_CLASS,
                      ),
                      size: ButtonSize.ICON,
                      variant: ButtonVariant.DEFAULT,
                    })}
                  >
                    <ArrowUp className="size-4" />
                  </span>
                  <span aria-hidden="true" className={WORKING_CLASS}>
                    <Spinner tone="muted" />
                  </span>
                </div>
              </GridFrameCell>
            </GridFrameRow>

            <GridFrameRow
              as="ul"
              className={cn(
                'grid-flow-dense auto-rows-[15rem] grid-cols-2 lg:auto-rows-[17rem] lg:grid-cols-4',
                STAGGER_CLASS,
              )}
            >
              <MediaPiece
                asset={assetFor(assets, 'Short-form video')}
                className="row-span-2"
                opening={{
                  alt: opening.alts.video,
                  src: HOME_OPENING_CAMPAIGN.video,
                }}
                prompts={promptsFor('video')}
                destination={product.video.destination}
                detail="0:24"
                isPlayable
                label={product.video.label}
              />

              <TextPiece
                opening={<PostsDraft {...product.posts} {...opening.posts} />}
                prompts={promptsFor('posts')}
                destination={product.posts.destination}
                label={product.posts.label}
              >
                <PostsDraft {...product.posts} />
              </TextPiece>

              <MediaPiece
                asset={assetFor(assets, 'Images')}
                opening={{
                  alt: opening.alts.image,
                  src: HOME_OPENING_CAMPAIGN.image,
                }}
                prompts={promptsFor('images')}
                destination={product.images.destination}
                detail="4:5"
                label={product.images.label}
              />

              <MediaPiece
                asset={assetFor(assets, 'Presenter video')}
                className="row-span-2"
                opening={{
                  alt: opening.alts.presenter,
                  className: 'object-right',
                  src: HOME_OPENING_CAMPAIGN.presenter,
                }}
                prompts={promptsFor('presenter')}
                destination={product.presenter.destination}
                detail="0:38"
                isPlayable
                label={product.presenter.label}
              />

              <TextPiece
                opening={<ArticleDraft {...opening.articles} />}
                prompts={promptsFor('articles')}
                destination={product.articles.destination}
                label={product.articles.label}
              >
                <ArticleDraft {...product.articles} />
              </TextPiece>

              <TextPiece
                opening={
                  <NewsletterDraft
                    {...product.newsletters}
                    {...opening.newsletters}
                  />
                }
                prompts={promptsFor('newsletters')}
                destination={product.newsletters.destination}
                label={product.newsletters.label}
              >
                <NewsletterDraft {...product.newsletters} />
              </TextPiece>

              <TextPiece
                badge={
                  <Badge isMono variant="outline">
                    <MetaLine isInline items={['9:16', '1:1', '16:9']} />
                  </Badge>
                }
                className="col-span-2 pt-11"
                destination={product.ads.destination}
                label={product.ads.label}
                opening={
                  <AdsDraft
                    cta={product.ads.cta}
                    headline={opening.adHeadline}
                    images={HOME_OPENING_CAMPAIGN.ads}
                  />
                }
                prompts={promptsFor('ads')}
              >
                <AdsDraft
                  cta={product.ads.cta}
                  headline={product.ads.headline}
                  images={HOME_AD_RATIOS}
                />
              </TextPiece>

              <TextPiece
                className="col-span-2"
                opening={<VoiceDraft isOpening />}
                prompts={promptsFor('voice')}
                destination={product.voice.destination}
                label={product.voice.label}
              >
                <VoiceDraft />
              </TextPiece>
            </GridFrameRow>
          </GridFrame>
        </HomeBriefScene>
      </div>
    </section>
  );
}
