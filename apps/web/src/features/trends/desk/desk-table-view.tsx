'use client';

import { useBrandId } from '@contexts/user/brand-context/brand-context';
import {
  ButtonSize,
  ButtonVariant,
  formatPlatformLabel,
  SocialSourcePlatform,
  SourcePostActionType,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  AdsResearchItem,
  ISourcePost,
} from '@genfeedai/contracts/interfaces';
import { getRelativeTime } from '@helpers/formatting/date/date.helper';
import { formatCompactNumber } from '@helpers/formatting/format/format.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { usePrefetchOnIntent } from '@hooks/navigation/use-prefetch-on-intent/use-prefetch-on-intent';
import type {
  TrendItem,
  TrendSourceItem,
} from '@props/trends/trends-page.props';
import type { TableColumn } from '@props/ui/display/table.props';
import { ContentRunsService } from '@services/content/content-runs.service';
import { ClipboardService } from '@services/core/clipboard.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { SourcePostsService } from '@services/social/source-posts.service';
import ConnectedAccountAvatar from '@ui/display/connected-account/ConnectedAccountAvatar';
import AppTable from '@ui/display/table/Table';
import TableDateCell from '@ui/display/table/TableDateCell';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@ui/primitives/hover-card';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { MetaLine } from '@ui/typography/meta-line';
import {
  buildSourcePostVariationsHref,
  buildTrendSourceAgentHref,
  buildTrendSourcePrompt,
} from '@utils/url/desktop-loop-url.util';
import {
  Copy,
  ExternalLink,
  FileText,
  MessageSquare,
  MoreHorizontal,
  Repeat2,
  Sparkles,
  Zap,
} from 'lucide-react';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import { formatLongevity } from '@/features/research/ads/ads-metric.helpers';
import { useOptionalDiscoveryRemix } from '@/features/research/remix/DiscoveryRemixProvider';
import DeskMediaPreview from '@/features/trends/desk/desk-media-preview';
import type { DiscoveryDeskItem } from '@/features/trends/props/discovery-desk.props';
import { getSafeExternalUrl } from '@/features/trends/shared/safe-external-url';

/** Mirrors `following-page.tsx`'s `normalizeTrendContentType` — duplicated
 * here on purpose since that file is scheduled for deletion once the Desk
 * ships. */
function normalizeTrendContentType(
  contentType: string,
): TrendSourceItem['contentType'] {
  if (
    contentType === 'image' ||
    contentType === 'post' ||
    contentType === 'tweet' ||
    contentType === 'video'
  ) {
    return contentType;
  }
  return contentType === 'reel' ? 'video' : 'post';
}

/** Builds the `TrendItem`/`TrendSourceItem` pair the shared agent-prompt and
 * copy-prompt builders in `desktop-loop-url.util.ts` expect. `viral_video`
 * items have no such pair — they carry no durable source reference and
 * surface as research context only (see `desk-items.ts`). */
function toTrendSourcePair(
  item: DiscoveryDeskItem,
): { source: TrendSourceItem; trend: TrendItem } | null {
  if (item.raw.kind === 'trend') {
    const raw = item.raw.item;
    const trend: TrendItem = {
      expiresAt: raw.publishedAt || new Date().toISOString(),
      growthRate: 0,
      id: raw.trendId,
      isCurrent: true,
      mentions: raw.trendMentions,
      metadata: {
        source: raw.sourceClassification ? 'public-reference' : 'apify',
      },
      platform: raw.platform,
      requiresAuth: raw.requiresAuth,
      sourcePreviewState: raw.sourcePreviewState,
      sourcePreviewTotal: 1,
      topic: raw.trendTopic,
      viralityScore: raw.trendViralityScore,
    };
    const source: TrendSourceItem = {
      authorHandle: raw.authorHandle,
      contentType: raw.contentType,
      id: raw.id,
      mediaUrl: raw.mediaUrl,
      metrics: raw.metrics,
      platform: raw.platform,
      publishedAt: raw.publishedAt,
      sourceClassification: raw.sourceClassification,
      sourceReferenceId: raw.sourceReferenceId,
      sourceUrl: raw.sourceUrl,
      text: raw.text,
      thumbnailUrl: raw.thumbnailUrl,
      title: raw.title,
    };
    return { source, trend };
  }

  if (item.raw.kind === 'source_post') {
    const post = item.raw.post;
    const topic = post.text?.slice(0, 80) || `${post.platform} source post`;
    const trend: TrendItem = {
      expiresAt: post.publishedAt ?? new Date().toISOString(),
      growthRate: 0,
      id: `source-post-${post.id}`,
      isCurrent: true,
      mentions: 1,
      metadata: {
        sampleContent: post.text ?? undefined,
        source: 'public-reference',
      },
      platform: post.platform,
      requiresAuth: false,
      sourcePreviewState: 'live',
      sourcePreviewTotal: 1,
      topic,
      viralityScore: 0,
    };
    const source: TrendSourceItem = {
      authorHandle: post.authorHandle ?? undefined,
      contentType: normalizeTrendContentType(post.contentType),
      id: post.id,
      mediaUrl: post.mediaUrls?.[0],
      metrics: post.metrics,
      platform: post.platform,
      publishedAt: post.publishedAt ?? undefined,
      sourceReferenceId: post.externalId,
      sourceUrl: post.sourceUrl ?? '',
      text: post.text ?? undefined,
      thumbnailUrl: post.thumbnailUrl ?? post.mediaUrls?.[0] ?? undefined,
      title: topic,
    };
    return { source, trend };
  }

  return null;
}

interface DeskRowActionsProps {
  href: (path: string) => string;
  item: DiscoveryDeskItem;
  onSelectFinding?: (item: DiscoveryDeskItem) => void;
}

/**
 * The row's action cluster. It is a component rather than an inline `render`
 * body so each row owns its own hooks and request state — the pattern
 * `trend-content-card.tsx` and `SourcePostCard` already use.
 */
function DeskRowActions({ href, item, onSelectFinding }: DeskRowActionsProps) {
  const brandId = useBrandId();
  const router = useRouter();
  const remixSurface = useOptionalDiscoveryRemix();
  const translateCard = useTranslations('pages.discoveryTrends.card');
  const translateFollowing = useTranslations('common.following');
  const notifications = useMemo(() => NotificationsService.getInstance(), []);
  const clipboardService = useMemo(() => ClipboardService.getInstance(), []);
  const getContentRunsService = useAuthedService((token: string) =>
    ContentRunsService.getInstance(token),
  );
  const getSourcePostsService = useAuthedService((token: string) =>
    SourcePostsService.getInstance(token),
  );

  const [isSavingBrief, setIsSavingBrief] = useState(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);

  const pair = useMemo(() => toTrendSourcePair(item), [item]);
  const safeSourceUrl = getSafeExternalUrl(item.sourceUrl);
  const isTwitterSourcePost =
    item.raw.kind === 'source_post' &&
    item.platform === SocialSourcePlatform.TWITTER;

  const getIntentProps = usePrefetchOnIntent();
  // Where the remix opens when no in-page remix surface handles it. Known at
  // render, so the destination is prepared as soon as the pointer or focus
  // reaches the control instead of when it is clicked.
  const remixHref = useMemo(() => {
    const selector = item.remixSelector;
    if (!selector || remixSurface) return null;
    if (
      selector.kind !== 'source_post' &&
      selector.kind !== 'trend_reference'
    ) {
      return null;
    }
    return href(
      buildSourcePostVariationsHref({
        platform: item.platform,
        sourcePostId:
          selector.kind === 'source_post' ? selector.sourcePostId : undefined,
        sourceReferenceId:
          selector.kind === 'trend_reference'
            ? selector.sourceReferenceId
            : undefined,
        trendId:
          selector.kind === 'trend_reference' ? selector.trendId : undefined,
      }),
    );
  }, [href, item.platform, item.remixSelector, remixSurface]);
  const agentHref = useMemo(
    () => (pair ? buildTrendSourceAgentHref(pair.trend, pair.source) : null),
    [pair],
  );

  const handleRemix = useCallback(() => {
    if (!item.remixSelector) return;
    if (remixSurface) {
      void remixSurface.openRemix(item.remixSelector);
      return;
    }
    if (remixHref) router.push(remixHref);
  }, [item.remixSelector, remixHref, remixSurface, router]);

  const handleCopyPrompt = useCallback(async () => {
    if (!pair) return;
    try {
      await clipboardService.copyToClipboard(
        buildTrendSourcePrompt(pair.trend, pair.source),
      );
      notifications.success('Prompt copied');
    } catch (error) {
      logger.error('Failed to copy trend content prompt', error);
      notifications.error('Failed to copy prompt');
    }
  }, [clipboardService, notifications, pair]);

  const handleOpenSource = useCallback(() => {
    if (!safeSourceUrl) return;
    window.open(safeSourceUrl, '_blank', 'noopener,noreferrer');
  }, [safeSourceUrl]);

  const handleSendToAgent = useCallback(() => {
    if (agentHref) router.push(agentHref);
  }, [agentHref, router]);

  const handleSaveBrief = useCallback(async () => {
    if (item.raw.kind !== 'trend' || !brandId) return;
    const raw = item.raw.item;
    try {
      setIsSavingBrief(true);
      const service = await getContentRunsService();
      await service.createResearchBriefRun(brandId, {
        angle: raw.title || raw.trendTopic,
        channelFit: `${raw.platform} ${raw.contentType} with ${raw.trendViralityScore} virality score`,
        contentType: raw.contentType,
        evidence: [
          raw.title,
          raw.text,
          raw.authorHandle ? `Creator: @${raw.authorHandle}` : undefined,
          raw.sourceUrl ? `Source: ${raw.sourceUrl}` : undefined,
        ].filter((value): value is string => Boolean(value)),
        hypothesis: `Remix ${raw.trendTopic} into a brand-fit ${raw.platform} execution.`,
        matchedTrends: raw.matchedTrends,
        metrics: raw.metrics,
        platform: raw.platform,
        sourceContentId: raw.id,
        sourceReferenceId: raw.sourceReferenceId,
        sourceUrl: raw.sourceUrl,
        text: raw.text,
        title: raw.title,
        trendId: raw.trendId,
        trendTopic: raw.trendTopic,
      });
      notifications.success('Brief saved to Content Runs');
    } catch (error) {
      logger.error('Failed to save research brief', error);
      notifications.error('Failed to save brief');
    } finally {
      setIsSavingBrief(false);
    }
  }, [brandId, getContentRunsService, item, notifications]);

  const handleCreateDraft = useCallback(
    async (actionType: SourcePostActionType) => {
      if (item.raw.kind !== 'source_post' || !brandId) return;
      const post: ISourcePost = item.raw.post;
      try {
        setBusyAction(actionType);
        const service = await getSourcePostsService();
        await service.createDraft(post.id, { actionType }, { brandId });
        notifications.success('Draft created');
      } catch (error) {
        logger.error('Failed to create source post draft', error);
        notifications.error('Failed to create draft');
      } finally {
        setBusyAction(null);
      }
    },
    [brandId, getSourcePostsService, item, notifications],
  );

  return (
    // Icon-only row actions. The shared table overlays them on the row and
    // reveals them on hover or keyboard focus. Kept as a component because each
    // row owns request state and a per-row overflow menu.
    <div className="flex items-center justify-end gap-1">
      {item.remixSelector ? (
        <Button
          ariaLabel={translateCard('actions.remix')}
          icon={<Sparkles className="size-3.5" />}
          onClick={handleRemix}
          {...getIntentProps(remixHref)}
          size={ButtonSize.ICON}
          tooltip={translateCard('actions.remix')}
          tooltipPosition="left"
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        />
      ) : (
        <SimpleTooltip
          label={translateCard(
            item.raw.kind === 'ad' &&
              item.raw.ad.usagePolicy === 'disclosure_only'
              ? 'actions.disclosureOnly'
              : 'actions.remixUnavailable',
          )}
        >
          <Button
            ariaLabel={translateCard('actions.remix')}
            icon={<Sparkles className="size-3.5" />}
            isDisabled
            size={ButtonSize.ICON}
            variant={ButtonVariant.GHOST}
          />
        </SimpleTooltip>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            ariaLabel="More actions"
            icon={<MoreHorizontal className="size-4" />}
            size={ButtonSize.ICON}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {isTwitterSourcePost ? (
            <>
              <DropdownMenuItem
                disabled={busyAction === SourcePostActionType.REPLY}
                onSelect={() => {
                  void handleCreateDraft(SourcePostActionType.REPLY);
                }}
              >
                <MessageSquare className="size-4" />
                {translateFollowing('actions.reply')}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={busyAction === SourcePostActionType.QUOTE}
                onSelect={() => {
                  void handleCreateDraft(SourcePostActionType.QUOTE);
                }}
              >
                <Zap className="size-4" />
                {translateFollowing('actions.quote')}
              </DropdownMenuItem>
              <DropdownMenuItem
                disabled={busyAction === SourcePostActionType.REPOST}
                onSelect={() => {
                  void handleCreateDraft(SourcePostActionType.REPOST);
                }}
              >
                <Repeat2 className="size-4" />
                {translateFollowing('actions.repost')}
              </DropdownMenuItem>
            </>
          ) : null}
          {item.raw.kind === 'source_post' ? (
            <DropdownMenuItem
              disabled={busyAction === SourcePostActionType.DRAFT}
              onSelect={() => {
                void handleCreateDraft(SourcePostActionType.DRAFT);
              }}
            >
              <FileText className="size-4" />
              {translateFollowing('actions.createDraft')}
            </DropdownMenuItem>
          ) : null}
          {item.raw.kind === 'trend' ? (
            <DropdownMenuItem
              disabled={isSavingBrief}
              onSelect={() => {
                void handleSaveBrief();
              }}
            >
              <FileText className="size-4" />
              {isSavingBrief ? 'Saving brief…' : 'Save brief'}
            </DropdownMenuItem>
          ) : null}
          {pair ? (
            <DropdownMenuItem
              onSelect={() => {
                void handleCopyPrompt();
              }}
            >
              <Copy className="size-4" />
              {translateCard('actions.copyPrompt')}
            </DropdownMenuItem>
          ) : null}
          {safeSourceUrl ? (
            <DropdownMenuItem onSelect={handleOpenSource}>
              <ExternalLink className="size-4" />
              {translateCard('actions.openSource')}
            </DropdownMenuItem>
          ) : null}
          {pair ? (
            <DropdownMenuItem
              onSelect={handleSendToAgent}
              {...getIntentProps(agentHref)}
            >
              <Zap className="size-4" />
              {translateCard('actions.sendToAgent')}
            </DropdownMenuItem>
          ) : null}
          {onSelectFinding ? (
            <DropdownMenuItem onSelect={() => onSelectFinding(item)}>
              {translateCard('actions.useAsContext')}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

/**
 * Page of a Desk finding, when it has one. Only trend findings are records
 * with their own detail page; source posts and viral videos open in the
 * sidebar (or inline) only.
 */
function getFindingDetailPath(item: DiscoveryDeskItem): string | null {
  return item.raw.kind === 'trend'
    ? `${APP_ROUTES.DISCOVERY.TRENDS}/${item.raw.item.trendId}`
    : null;
}

/**
 * Title cell. The label links to the finding's page when it has one; the rest
 * of the row opens the finding's detail, so the cell holds no toggle of its own
 * (a link may not nest in a button).
 */
function DeskContentCell({
  detailHref,
  isExpanded,
  isPreviewActive,
  item,
  onPreview,
}: {
  detailHref: string | null;
  isExpanded: boolean;
  isPreviewActive: boolean;
  item: DiscoveryDeskItem;
  onPreview: (key: string | null) => void;
}) {
  const title = item.title || item.text || item.trendTopic || 'Untitled';
  return (
    <HoverCard open={isPreviewActive && !isExpanded}>
      <HoverCardTrigger asChild>
        <div
          className="relative flex items-start gap-2 text-left"
          onPointerEnter={() => onPreview(item.key)}
          onPointerLeave={() => onPreview(null)}
        >
          {item.thumbnailUrl ? (
            <span className="relative block size-10 shrink-0 overflow-hidden rounded-md bg-muted">
              <Image
                alt=""
                className="object-cover"
                fill
                sizes="40px"
                src={item.thumbnailUrl}
                unoptimized
              />
            </span>
          ) : null}
          <span className="min-w-0">
            {detailHref ? (
              <Link
                className="block truncate text-sm font-medium text-foreground hover:underline"
                href={detailHref}
              >
                {title}
              </Link>
            ) : (
              <span className="block truncate text-sm font-medium text-foreground">
                {title}
              </span>
            )}
            {item.text && item.title ? (
              <span className="block truncate text-xs text-foreground/60">
                {item.text}
              </span>
            ) : null}
          </span>
        </div>
      </HoverCardTrigger>
      {isPreviewActive && !isExpanded ? (
        <HoverCardContent
          side="bottom"
          align="start"
          className="w-80 p-0 overflow-hidden"
        >
          <DeskMediaPreview item={item} isActive className="min-h-[200px]" />
        </HoverCardContent>
      ) : null}
    </HoverCard>
  );
}

/** Detail panel shown beneath an expanded row. */
function DeskExpandedDetail({
  item,
  isActive,
}: {
  item: DiscoveryDeskItem;
  isActive: boolean;
}) {
  return (
    <>
      <DeskMediaPreview
        item={item}
        isActive={isActive}
        className="min-h-[200px] max-w-md"
      />
      {item.text ? (
        <p className="mt-3 max-w-2xl text-sm text-foreground/70">{item.text}</p>
      ) : null}
    </>
  );
}

/**
 * The Desk's dense, keyboard-navigable table view (Direction A).
 *
 * It renders through the shared `Table`, like every other table surface, so
 * selection, the row frame, empty and loading states come from one place
 * instead of being rebuilt on the raw primitives. Cells that need request
 * state stay components, so each row still owns its own hooks.
 */
export default function DeskTableView({
  cursorKey,
  href,
  items,
  onCursor,
  onSelectAd,
  onSelectFinding,
  onToggleSelect,
  selection,
}: {
  cursorKey: string | null;
  href: (path: string) => string;
  items: DiscoveryDeskItem[];
  onCursor: (key: string) => void;
  onSelectAd?: (ad: AdsResearchItem) => void;
  onSelectFinding?: (item: DiscoveryDeskItem) => void;
  onToggleSelect: (key: string) => void;
  selection: Set<string>;
}) {
  const translateDesk = useTranslations('pages.discoveryTrends.desk');
  const translateCard = useTranslations('pages.discoveryTrends.card');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [previewKey, setPreviewKey] = useState<string | null>(null);
  const handlePreview = useCallback(
    (key: string | null) => setPreviewKey(key),
    [],
  );
  const handleToggleExpanded = useCallback((key: string) => {
    setExpandedKey((previous) => (previous === key ? null : key));
  }, []);

  // The Desk owns selection as a Set keyed by row, and the shared table
  // reports the whole selected list. Toggle only what actually changed so a
  // select-all still arrives as one toggle per row.
  const handleSelectionChange = useCallback(
    (selectedIds: string[]) => {
      const next = new Set(selectedIds);
      for (const key of next) {
        if (!selection.has(key)) onToggleSelect(key);
      }
      for (const key of selection) {
        if (!next.has(key)) onToggleSelect(key);
      }
    },
    [onToggleSelect, selection],
  );

  const getDetailHref = useCallback(
    (item: DiscoveryDeskItem): string | null => {
      const path = getFindingDetailPath(item);
      return path ? href(path) : null;
    },
    [href],
  );

  // A row opens the finding: in the research sidebar when the Desk is embedded
  // in the workspace, inline beneath the row everywhere else.
  const handleRowClick = useCallback(
    (item: DiscoveryDeskItem) => {
      onCursor(item.key);
      if (item.raw.kind === 'ad' && onSelectAd) {
        onSelectAd(item.raw.ad);
        return;
      }
      if (onSelectFinding) {
        onSelectFinding(item);
        return;
      }
      handleToggleExpanded(item.key);
    },
    [handleToggleExpanded, onCursor, onSelectAd, onSelectFinding],
  );

  const columns = useMemo<TableColumn<DiscoveryDeskItem>[]>(
    () => [
      {
        header: translateDesk('tableHeaders.author'),
        key: 'author',
        render: (item) => (
          <div className="flex items-center gap-2">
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
            <span className="truncate text-sm text-foreground/80">
              {item.authorHandle
                ? `@${item.authorHandle}`
                : item.authorName || formatPlatformLabel(item.platform)}
            </span>
          </div>
        ),
      },
      {
        className: 'max-w-sm',
        header: translateDesk('tableHeaders.content'),
        key: 'content',
        render: (item) => (
          <DeskContentCell
            detailHref={getDetailHref(item)}
            isExpanded={expandedKey === item.key}
            isPreviewActive={previewKey === item.key}
            item={item}
            onPreview={handlePreview}
          />
        ),
      },
      {
        header: translateDesk('tableHeaders.source'),
        key: 'source',
        render: (item) => (
          <div className="flex flex-wrap items-center gap-1">
            <Badge variant={item.kind === 'ad' ? 'info' : 'secondary'}>
              {item.kind === 'ad' ? translateCard('paidBadge') : item.source}
            </Badge>
            {item.kind === 'ad' && item.isProven ? (
              <Badge variant="success">{translateCard('provenBadge')}</Badge>
            ) : null}
          </div>
        ),
      },
      {
        className: 'text-xs text-foreground/70',
        header: translateDesk('tableHeaders.velocity'),
        key: 'velocity',
        render: (item) =>
          item.kind === 'ad'
            ? '—'
            : translateCard('velocityPerHour', {
                value: formatCompactNumber(item.velocity),
              }),
      },
      {
        className: 'text-xs text-foreground/70',
        header: translateDesk('tableHeaders.virality'),
        key: 'virality',
        render: (item) =>
          item.kind === 'ad' ? (
            '—'
          ) : (
            <span className="inline-flex items-center gap-1">
              <Zap className="size-3.5" />
              {Math.round(item.virality)}
            </span>
          ),
      },
      {
        className: 'text-xs text-foreground/70',
        header: translateDesk('tableHeaders.engagement'),
        key: 'engagement',
        render: (item) =>
          item.kind === 'ad' && item.engagement === 0
            ? '—'
            : formatCompactNumber(item.engagement),
      },
      {
        className: 'text-xs text-foreground/60',
        header: translateDesk('tableHeaders.published'),
        key: 'published',
        render: (item) => {
          if (item.raw.kind === 'ad') {
            const longevityLabel = formatLongevity(item.raw.ad.longevity);
            const observedNode = item.raw.ad.observedAt ? (
              <span key="observed">
                {translateCard('readOn')}{' '}
                <TableDateCell hasTime={false} value={item.raw.ad.observedAt} />
              </span>
            ) : null;
            if (!longevityLabel && !observedNode) {
              return '—';
            }
            return <MetaLine isInline items={[longevityLabel, observedNode]} />;
          }
          return item.publishedAt ? getRelativeTime(item.publishedAt) : '—';
        },
      },
    ],
    [
      expandedKey,
      getDetailHref,
      previewKey,
      handlePreview,
      translateCard,
      translateDesk,
    ],
  );

  return (
    <AppTable
      ariaLabel={translateDesk('title')}
      columns={columns}
      framed={false}
      getItemId={(item) => item.key}
      getRowClassName={(item) =>
        cursorKey === item.key ? 'ring-1 ring-inset ring-primary/50' : ''
      }
      getRowKey={(item) => item.key}
      items={items}
      onRowClick={handleRowClick}
      renderRowActions={(item) => (
        <DeskRowActions
          href={href}
          item={item}
          onSelectFinding={onSelectFinding}
        />
      )}
      onSelectionChange={handleSelectionChange}
      renderExpandedRow={(item) =>
        expandedKey === item.key ? (
          <DeskExpandedDetail item={item} isActive={previewKey === item.key} />
        ) : undefined
      }
      selectable
      selectedIds={Array.from(selection)}
    />
  );
}
