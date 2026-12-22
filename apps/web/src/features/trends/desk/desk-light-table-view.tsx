'use client';

import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import { getPlatformIcon } from '@helpers/ui/platform-icon/platform-icon.helper';
import type { CollectionOverflowAction } from '@props/ui/collection/collection.props';
import Card from '@ui/card/Card';
import CollectionItemActions from '@ui/collection/CollectionItemActions';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import Masonry from '@ui/display/masonry/Masonry';
import { MASONRY_MEDIA_HOVER_CLASS } from '@ui/masonry/shared/masonry-hover-motion';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  Carousel,
  CarouselCounter,
  CarouselNext,
  CarouselPrevious,
} from '@ui/primitives/carousel';
import { Checkbox } from '@ui/primitives/checkbox';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import {
  hoverConcealClassName,
  hoverRevealClassName,
} from '@ui/styles/hover-reveal';
import { SELECTED_CARD_CLASS } from '@ui/styles/selected-card';
import DateText from '@ui/time/DateText';
import { MetaLine } from '@ui/typography/meta-line';
import { Text } from '@ui/typography/text';
import { Bookmark, ExternalLink, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import SocialMediaPlayer from '@/components/analytics/trends/social-media-player';
import AdsMediaTile from '@/features/research/ads/AdsMediaTile';
import { formatLongevity } from '@/features/research/ads/ads-metric.helpers';
import { useOptionalDiscoveryRemix } from '@/features/research/remix/DiscoveryRemixProvider';
import DeskCarouselSlides from '@/features/trends/desk/desk-carousel-slides';
import DeskMediaPreview from '@/features/trends/desk/desk-media-preview';
import { hasDeskMedia } from '@/features/trends/desk/desk-media-source';
import type {
  DeskLightCardProps,
  DeskLightTableViewProps,
  DiscoveryDeskItem,
} from '@/features/trends/props/discovery-desk.props';
import { getSafeExternalUrl } from '@/features/trends/shared/safe-external-url';

/** Every signal on these platforms is a video, so saying so adds nothing. */
const VIDEO_ONLY_PLATFORMS = new Set(['tiktok', 'youtube']);

function DeskPaidAdCard({
  isCursored,
  isSelected,
  isSelectionActive,
  item,
  onCursor,
  onSelectAd,
  onSelectFinding,
  onToggleSaveAd,
  onToggleSelect,
  savedMutating = false,
}: Pick<
  DeskLightCardProps,
  | 'isCursored'
  | 'isSelected'
  | 'isSelectionActive'
  | 'item'
  | 'onCursor'
  | 'onSelectAd'
  | 'onSelectFinding'
  | 'onToggleSaveAd'
  | 'onToggleSelect'
  | 'savedMutating'
>) {
  const remixSurface = useOptionalDiscoveryRemix();
  const translateCard = useTranslations('pages.discoveryTrends.card');
  const ad = item.raw.kind === 'ad' ? item.raw.ad : null;

  const handleRemix = useCallback(() => {
    if (!item.remixSelector || !remixSurface) return;
    void remixSurface.openRemix(item.remixSelector);
  }, [item.remixSelector, remixSurface]);

  if (!ad) return null;

  const isDisclosureOnly = ad.usagePolicy === 'disclosure_only';
  const safeSourceUrl = getSafeExternalUrl(ad.landingPageUrl);
  const previewUrl = ad.previewUrl || ad.imageUrls?.[0];
  const longevityLabel = formatLongevity(ad.longevity);
  const versionLabel =
    typeof ad.versionCount === 'number' && ad.versionCount > 1
      ? translateCard('versions', { count: ad.versionCount })
      : null;
  const observedLabel = ad.observedAt ? (
    <span key="observed">
      {translateCard('readOn')}{' '}
      <DateText hasTime={false} value={ad.observedAt} />
    </span>
  ) : null;
  const paidBadgeLabel = translateCard('paidBadge');
  const provenBadgeLabel = item.isProven
    ? translateCard('provenBadge')
    : undefined;
  const statItems = [
    previewUrl ? paidBadgeLabel : null,
    previewUrl ? provenBadgeLabel : null,
    longevityLabel,
    versionLabel,
    observedLabel,
  ].filter(Boolean);
  const overflow: CollectionOverflowAction[] = [];

  if (onToggleSaveAd && !isDisclosureOnly) {
    overflow.push({
      icon: (
        <Bookmark className={cn('size-4', ad.savedAdId && 'fill-current')} />
      ),
      id: 'toggle-save-ad',
      isDisabled: savedMutating,
      label: translateCard(
        ad.savedAdId ? 'actions.unsaveAd' : 'actions.saveAd',
      ),
      onSelect: () => onToggleSaveAd([ad]),
    });
  }
  if (onSelectFinding) {
    overflow.push({
      id: 'use-as-context',
      label: translateCard('actions.useAsContext'),
      onSelect: () => onSelectFinding(item),
    });
  }
  if (safeSourceUrl) {
    overflow.push({
      href: safeSourceUrl,
      icon: <ExternalLink className="size-4" />,
      id: 'open-source',
      isExternal: true,
      label: translateCard('actions.openSource'),
    });
  }

  return (
    <AdsMediaTile
      body={item.text}
      eyebrow={
        ad.accountName ||
        ad.sourceLabel ||
        (formatPlatformLabel(ad.platform) ?? ad.platform)
      }
      isSelected={isCursored || isSelected}
      media={
        previewUrl
          ? {
              alt: ad.title,
              isVideo: Boolean(ad.videoUrls?.length),
              src: previewUrl,
            }
          : null
      }
      onOpen={() => {
        onCursor(item.key);
        onSelectAd?.(ad);
      }}
      openLabel={translateCard('actions.inspectAd', { title: ad.title })}
      overflow={overflow}
      platform={ad.platform}
      primaryAction={
        item.remixSelector ? (
          <Button
            className="w-full"
            icon={<Sparkles className="size-3.5" />}
            label={translateCard('actions.remix')}
            onClick={handleRemix}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            wrapperClassName="flex-1"
          />
        ) : (
          <SimpleTooltip
            label={translateCard(
              isDisclosureOnly
                ? 'actions.disclosureOnly'
                : 'actions.remixUnavailable',
            )}
          >
            <Button
              className="w-full"
              icon={<Sparkles className="size-3.5" />}
              isDisabled
              label={translateCard('actions.remix')}
              size={ButtonSize.SM}
              variant={ButtonVariant.SECONDARY}
              wrapperClassName="flex-1"
            />
          </SimpleTooltip>
        )
      }
      stat={
        statItems.length > 0 ? (
          <MetaLine isInline items={statItems} />
        ) : undefined
      }
      tags={[
        paidBadgeLabel,
        ...(provenBadgeLabel ? [provenBadgeLabel] : []),
        ...(ad.sourceLabel ? [ad.sourceLabel] : []),
      ]}
      testId={`desk-light-card-${item.key}`}
      title={ad.title}
      topRight={
        <div
          className={cn(
            'absolute top-2 right-2 z-20 transition-opacity duration-200',
            isSelected || isSelectionActive
              ? 'opacity-100'
              : hoverRevealClassName({ focus: 'within' }),
          )}
        >
          <Checkbox
            aria-label={translateCard('select', {
              title: ad.title || item.key,
            })}
            isChecked={isSelected}
            name={`select-${item.key}`}
            onChange={() => onToggleSelect(item.key)}
          />
        </div>
      }
      videoLabel={translateCard('videoBadge')}
    />
  );
}

function DeskLightCard({
  isCursored,
  isPreviewActive,
  onPreviewChange,
  isSelected,
  isSelectionActive,
  item,
  onCursor,
  onOpenVideo,
  onSelectFinding,
  onToggleSelect,
}: DeskLightCardProps) {
  const remixSurface = useOptionalDiscoveryRemix();
  const translateCard = useTranslations('pages.discoveryTrends.card');
  const [hasMediaFailed, setHasMediaFailed] = useState(false);

  const safeSourceUrl = getSafeExternalUrl(item.sourceUrl);
  const isVideo = item.contentType === 'video';

  const handleRemix = useCallback(() => {
    if (!item.remixSelector || !remixSurface) return;
    void remixSurface.openRemix(item.remixSelector);
  }, [item.remixSelector, remixSurface]);

  const overflowActions = useMemo<CollectionOverflowAction[]>(() => {
    const actions: CollectionOverflowAction[] = [];
    if (onSelectFinding) {
      actions.push({
        id: 'use-as-context',
        label: translateCard('actions.useAsContext'),
        onSelect: () => onSelectFinding(item),
      });
    }
    if (safeSourceUrl) {
      actions.push({
        href: safeSourceUrl,
        icon: <ExternalLink className="size-4" />,
        id: 'open-source',
        isExternal: true,
        label: translateCard('actions.openSource'),
      });
    }
    return actions;
  }, [item, onSelectFinding, safeSourceUrl, translateCard]);

  const label =
    item.title || item.text || item.trendTopic || translateCard('untitled');
  const handle = item.authorHandle
    ? `@${item.authorHandle}`
    : formatPlatformLabel(item.platform);
  const author = (
    <ConnectedAccountAvatar
      account={{
        avatarUrl: item.authorAvatarUrl,
        handle: item.authorHandle,
        name: item.authorName,
        platform: item.platform,
      }}
      isDecorative
      size="sm"
    />
  );
  const topic = item.matchedTrends[0] || item.trendTopic;
  const reason =
    item.source === 'following'
      ? translateCard('followingReason')
      : item.source === 'imported'
        ? translateCard('savedReason')
        : topic
          ? translateCard('topicReason', { topic })
          : translateCard('brandReason');
  const metricLabels = {
    views: translateCard('metrics.views'),
    likes: translateCard('metrics.likes'),
    comments: translateCard('metrics.comments'),
    shares: translateCard('metrics.shares'),
  };
  const isMediaTile = hasDeskMedia(item) && !hasMediaFailed;
  const slideUrls = item.mediaUrls ?? [];
  const isCarousel = isMediaTile && slideUrls.length > 1;
  const formatLabel =
    !isVideo || VIDEO_ONLY_PLATFORMS.has(item.platform)
      ? null
      : item.platform === 'instagram'
        ? translateCard('reelBadge')
        : translateCard('videoBadge');
  const details = [
    reason,
    item.publishedAt ? (
      <>
        {translateCard('published')} <DateText value={item.publishedAt} />
      </>
    ) : item.observedAt ? (
      <>
        {translateCard('observed')} <DateText value={item.observedAt} />
      </>
    ) : null,
    ...Object.entries(item.metrics).flatMap(([unit, value]) =>
      value === undefined
        ? []
        : [
            `${formatCompactNumber(value)} ${metricLabels[unit as keyof typeof metricLabels]}`,
          ],
    ),
  ];

  const preview = (
    <DeskMediaPreview
      className="rounded-none"
      isActive={isPreviewActive}
      isNativeAspect
      item={item}
      mediaClassName={MASONRY_MEDIA_HOVER_CLASS}
      onThumbnailError={isVideo ? undefined : () => setHasMediaFailed(true)}
    />
  );

  const cursorTarget = (
    <Button
      aria-current={isCursored || undefined}
      className="block w-full text-left"
      onClick={() => {
        onCursor(item.key);
        if (isVideo) onOpenVideo(item);
      }}
      onPointerEnter={() => onPreviewChange(item.key)}
      onPointerLeave={() => onPreviewChange(null)}
      onFocus={() => onPreviewChange(item.key)}
      onBlur={() => onPreviewChange(null)}
      textTransform="none"
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
    >
      {isMediaTile ? (
        <span className="relative block">
          {isCarousel ? (
            <DeskCarouselSlides urls={slideUrls}>{preview}</DeskCarouselSlides>
          ) : (
            preview
          )}
          {/* The wrappers own position and the hover hand-off, so each Badge keeps its own look. */}
          <span
            className={cn(
              'pointer-events-none absolute top-2 left-2',
              hoverConcealClassName(),
            )}
          >
            <Badge
              icon={getPlatformIcon(item.platform, 'size-3.5')}
              shape="pill"
              variant="overlay"
            >
              {formatLabel}
            </Badge>
          </span>
          <span
            className={cn(
              'pointer-events-none absolute inset-x-0 bottom-0 flex flex-col gap-1.5 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-3 pt-10 pb-14 text-white transition-opacity duration-200' /* design-system-allow-content-color -- media overlay */,
              hoverRevealClassName({ isInteractive: false }),
            )}
          >
            <span className="line-clamp-2 text-sm font-medium">{label}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-xs">
              {author}
              <span className="truncate font-medium">{handle}</span>
              <Text
                variant="eyebrow"
                className={
                  'ml-auto text-white/70' /* design-system-allow-content-color -- media overlay */
                }
              >
                {item.source}
              </Text>
            </span>
            {/* Touch shows this overlay at rest, so it keeps to the title there. */}
            <MetaLine
              className="line-clamp-2 [@media(hover:none)]:hidden"
              color="inherit"
              items={details}
            />
          </span>
        </span>
      ) : (
        <span className="flex flex-col gap-2.5 p-3.5 [@media(hover:none)]:pb-14">
          <span className="flex min-w-0 items-center gap-2 pr-7 text-sm text-foreground/80">
            {author}
            <span className="truncate">{handle}</span>
          </span>
          {item.title && item.text && item.title !== item.text ? (
            <span className="text-sm font-semibold leading-snug text-foreground">
              {item.title}
            </span>
          ) : null}
          <span className="line-clamp-8 whitespace-pre-line text-sm leading-relaxed text-foreground">
            {item.text || label}
          </span>
          <span className="flex items-end justify-between gap-2">
            <MetaLine items={details} />
            <Badge variant="secondary">{item.source}</Badge>
          </span>
        </span>
      )}
    </Button>
  );
  return (
    <Card
      padding={CardPadding.NONE}
      gap={CardGap.NONE}
      isInteractive
      isSelected={isCursored}
      className={cn(
        'group group/tile relative overflow-hidden',
        isSelected && SELECTED_CARD_CLASS,
      )}
      data-motion={isSelected ? 'allow' : undefined}
      data-testid={`desk-light-card-${item.key}`}
    >
      {/* The cursor target, the arrows, the checkbox and the actions are siblings, never nested. */}
      {isCarousel ? (
        <Carousel label={translateCard('carousel', { title: label })}>
          {cursorTarget}
          <CarouselCounter className="pointer-events-none absolute top-2 left-1/2 z-10 -translate-x-1/2" />
          <CarouselPrevious
            className={cn('z-10', hoverRevealClassName({ focus: 'within' }))}
            label={translateCard('previousSlide')}
          />
          <CarouselNext
            className={cn('z-10', hoverRevealClassName({ focus: 'within' }))}
            label={translateCard('nextSlide')}
          />
        </Carousel>
      ) : (
        cursorTarget
      )}

      <div
        className={cn(
          'absolute top-2 right-2 z-20 transition-opacity duration-200',
          isSelected || isSelectionActive
            ? 'opacity-100'
            : hoverRevealClassName({ focus: 'within' }),
        )}
      >
        <Checkbox
          aria-label={translateCard('select', {
            title: item.title || item.text || item.key,
          })}
          isChecked={isSelected}
          name={`select-${item.key}`}
          onChange={() => onToggleSelect(item.key)}
        />
      </div>

      <CollectionItemActions
        className={cn(
          'absolute inset-x-0 bottom-0 z-20 w-full px-3 pt-6 pb-3 transition-opacity duration-200',
          !isMediaTile && 'bg-gradient-to-t from-card via-card to-transparent',
          hoverRevealClassName(),
        )}
        overflow={overflowActions}
        primary={
          item.remixSelector ? (
            <Button
              className="w-full"
              icon={<Sparkles className="size-3.5" />}
              label={translateCard('actions.remix')}
              onClick={handleRemix}
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
              wrapperClassName="flex-1"
            />
          ) : (
            <SimpleTooltip label={translateCard('actions.remixUnavailable')}>
              <Button
                className="w-full"
                icon={<Sparkles className="size-3.5" />}
                isDisabled
                label={translateCard('actions.remix')}
                size={ButtonSize.SM}
                variant={ButtonVariant.SECONDARY}
                wrapperClassName="flex-1"
              />
            </SimpleTooltip>
          )
        }
      />
    </Card>
  );
}

/**
 * Direction B: the "Light table", `DiscoveryDeskItem[]` on the Library's
 * ordered masonry. Media signals keep their own shape (vertical video stays
 * vertical) with the shared hover zoom and a gradient caption; posts without
 * media are text tiles at their natural height. Remix is the one visible
 * action, revealed on hover with the overflow menu — same selection and
 * keyboard behaviour as `DeskTableView`.
 */
export default function DeskLightTableView({
  cursorKey,
  items,
  onCursor,
  onSelectAd,
  onSelectFinding,
  onToggleSaveAd,
  onToggleSelect,
  savedMutating,
  selection,
}: DeskLightTableViewProps) {
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const [openedVideo, setOpenedVideo] = useState<DiscoveryDeskItem | null>(
    null,
  );
  return (
    <div data-testid="desk-light-table-grid">
      <Masonry>
        {items.map((item) =>
          item.raw.kind === 'ad' ? (
            <DeskPaidAdCard
              key={item.key}
              isCursored={cursorKey === item.key}
              isSelected={selection.has(item.key)}
              isSelectionActive={selection.size > 0}
              item={item}
              onCursor={onCursor}
              onSelectAd={onSelectAd}
              onSelectFinding={onSelectFinding}
              onToggleSaveAd={onToggleSaveAd}
              onToggleSelect={onToggleSelect}
              savedMutating={savedMutating}
            />
          ) : (
            <DeskLightCard
              key={item.key}
              isCursored={cursorKey === item.key}
              isPreviewActive={previewKey === item.key}
              onPreviewChange={setPreviewKey}
              isSelected={selection.has(item.key)}
              isSelectionActive={selection.size > 0}
              item={item}
              onCursor={onCursor}
              onOpenVideo={setOpenedVideo}
              onSelectFinding={onSelectFinding}
              onToggleSelect={onToggleSelect}
            />
          ),
        )}
      </Masonry>
      <Dialog
        open={openedVideo !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setOpenedVideo(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {openedVideo?.title ||
                openedVideo?.text ||
                formatPlatformLabel(openedVideo?.platform)}
            </DialogTitle>
          </DialogHeader>
          <DialogBody>
            {openedVideo ? (
              <SocialMediaPlayer
                contentType="video"
                mediaUrl={openedVideo.mediaUrl}
                playbackUrl={openedVideo.playbackUrl}
                sourceUrl={openedVideo.sourceUrl}
                thumbnailUrl={openedVideo.thumbnailUrl}
                title={
                  openedVideo.title ||
                  openedVideo.text ||
                  formatPlatformLabel(openedVideo.platform) ||
                  undefined
                }
                sourcePostId={
                  openedVideo.kind === 'source_post' ? openedVideo.id : null
                }
                trendReferenceId={
                  openedVideo.raw.kind === 'trend'
                    ? (openedVideo.raw.item.sourceReferenceId ?? null)
                    : null
                }
                trendVideoId={
                  openedVideo.kind === 'viral_video' ? openedVideo.id : null
                }
              />
            ) : null}
          </DialogBody>
        </DialogContent>
      </Dialog>
    </div>
  );
}
