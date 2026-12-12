import '@mcp/ui/preview-runtime';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  CardPadding,
  ComponentSize,
  formatPlatformLabel,
} from '@genfeedai/contracts';
import { SCHEDULED_RELEASE_BATCH_PREVIEW_MAX } from '@genfeedai/contracts/interfaces/content/scheduled-release-batch.interface';
import type {
  McpApprovalDecision,
  McpCard,
  McpCardAccount,
  McpCardAction,
  McpCardMedia,
  McpCardScheduleReview,
  McpCardScheduleReviewChannel,
  McpCardView,
  McpOrganizationSwitcher,
} from '@mcp/shared/interfaces/mcp-app.interface';
import type {
  BrandListProps,
  CardPreviewProps,
  FollowUpState,
  ImagePreview,
  MediaPreviewProps,
  PendingResponse,
  PreviewBridge,
  PreviewProps,
  VersionReviewItemProps,
} from '@mcp/shared/interfaces/mcp-preview.interface';
import {
  CARD_APPROVAL_PROOF_ARGUMENT,
  CARD_APPROVAL_PROOF_META_KEY,
} from '@mcp/ui/card-approval-proof';
import { CardBoundary } from '@mcp/ui/card-boundary';
import {
  localCalendarDays,
  localDayKey,
  parseDay,
} from '@mcp/ui/card-calendar';
import { CalendarSlot } from '@mcp/ui/card-calendar-slot';
import { readComposer } from '@mcp/ui/card-composer-data';
import { scheduleApproveLabel } from '@mcp/ui/card-fields';
import {
  FollowUpButtons,
  OrganizationSwitcher,
  presentStatus,
  ReloadPreviewButton,
  StatusText,
} from '@mcp/ui/card-parts';
import { ScheduleReviewDetails } from '@mcp/ui/card-schedule-review-details';
import {
  Description,
  IconAction,
  LEADING_AT_SIGN_PATTERN,
  SummaryCard,
} from '@mcp/ui/card-summary';
import {
  mediaUrl,
  record,
  safeUrl,
  text,
  trustedAvatarUrl,
} from '@mcp/ui/card-urls';
import { VersionSplit, VersionsReview } from '@mcp/ui/card-versions';
import {
  hasShowableMedia,
  mergeFresh,
  readFreshCard,
  useMediaFailure,
} from '@mcp/ui/use-card-media';
import uiMessages from '@preview-messages/ui';
import Card from '@ui/card/Card';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import VideoPlayer from '@ui/display/video-player/VideoPlayer';
import MediaPlayer from '@ui/media-player/MediaPlayer';
import PlatformPreview from '@ui/posts/platform-preview/PlatformPreview';
import { Badge } from '@ui/primitives/badge';
import { BrandAvatar } from '@ui/primitives/brand-avatar';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@ui/primitives/dialog';
import { EmptyState } from '@ui/primitives/empty-state';
import { Progress } from '@ui/primitives/progress';
import { Skeleton } from '@ui/primitives/skeleton';
import Spinner from '@ui/primitives/spinner';
import { Heading } from '@ui/typography/heading';
import { Text } from '@ui/typography/text';
import { BookOpen, ExternalLink, Maximize2, Music } from 'lucide-react';
import Image from 'next/image';
import { NextIntlClientProvider } from 'next-intl';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { z } from 'zod';

/**
 * Cards drawn from one result: a full scheduling review is every post of a
 * batch the chat can approve plus the closing card that answers it (#13003),
 * so none of the posts or the Approve is cut off.
 */
const CARDS_MAX = SCHEDULED_RELEASE_BATCH_PREVIEW_MAX + 1;
/** Slides drawn on one card: the longest carousel a platform takes. */
const CARD_MEDIA_MAX = 35;
/** Settings and holds listed on one reviewed post, so none is hidden. */
const REVIEW_LINES_MAX = 200;

const persistedFollowUps = z
  .array(
    z.object({
      cardId: z.string().max(200),
      prompt: z.string().max(600),
      label: z.string().max(40),
      status: z.enum(['pending', 'accepted', 'unknown']),
    }),
  )
  .max(24);

function restoreFollowUps(): Map<string, FollowUpState> {
  const parsed = persistedFollowUps.safeParse(
    record(record(Reflect.get(window, 'openai')).widgetState).genfeedFollowUps,
  );
  return new Map(
    parsed.success
      ? parsed.data.map(({ cardId, ...state }) => [
          cardId,
          {
            ...state,
            status: state.status === 'pending' ? 'unknown' : state.status,
          },
        ])
      : [],
  );
}

function persistFollowUps(states: Map<string, FollowUpState>) {
  const host = record(Reflect.get(window, 'openai'));
  if (typeof host.setWidgetState !== 'function') return;
  try {
    host.setWidgetState({
      ...record(host.widgetState),
      genfeedFollowUps: [...states]
        .filter(([, state]) => state.status !== 'failed')
        .slice(-24)
        .map(([cardId, state]) => ({ cardId, ...state })),
    });
  } catch {
    // Widget persistence is optional; the live card still keeps its lock.
  }
}

/** The connected account a row names; an avatar must come from a trusted origin. */
function readAccount(
  value: unknown,
  platform: string,
): McpCardAccount | undefined {
  const account = record(value);
  const handle = text(account.handle);
  const name = text(account.name);
  const avatarUrl = safeUrl(account.avatarUrl);
  if (!platform || (!handle && !name && !avatarUrl)) return undefined;
  return { platform, avatarUrl, handle, name };
}
function card(value: unknown): McpCard | undefined {
  const row = record(value);
  if (
    ![
      'post',
      'article',
      'image',
      'video',
      'audio',
      'media',
      'summary',
    ].includes(text(row.kind))
  )
    return undefined;
  return {
    id: text(row.id),
    title: text(row.title),
    description: text(row.description),
    body: text(row.body) || undefined,
    organization: text(row.organization) || undefined,
    kind: row.kind as McpCard['kind'],
    status: text(row.status),
    platform: text(row.platform),
    date: text(row.date),
    url: safeUrl(row.url),
    thumbnailUrl: safeUrl(row.thumbnailUrl),
    mediaUrl: safeUrl(row.mediaUrl),
    avatarUrl: safeUrl(row.avatarUrl),
    account: readAccount(row.account, text(row.platform)),
    composer: readComposer(row.composer),
    issues: Array.isArray(row.issues)
      ? row.issues.slice(0, 12).flatMap((value) => {
          const item = record(value);
          return text(item.message) &&
            (item.severity === 'error' || item.severity === 'warning')
            ? [{ message: text(item.message), severity: item.severity }]
            : [];
        })
      : undefined,
    actions: Array.isArray(row.actions)
      ? row.actions.slice(0, 6).flatMap((value): McpCardAction[] => {
          const item = record(value);
          if (item.kind === 'select_brand' && text(item.brandId))
            return [
              {
                kind: 'select_brand',
                brandId: text(item.brandId),
                label: text(item.label) || 'Select',
              },
            ];
          if (
            item.kind === 'resolve_approval' &&
            text(item.approvalId) &&
            (item.decision === 'approve' ||
              item.decision === 'decline' ||
              item.decision === 'request_changes')
          )
            return [
              {
                kind: 'resolve_approval',
                approvalId: text(item.approvalId),
                decision: item.decision,
                label: text(item.label) || 'Approve',
                organization: text(row.organization) || undefined,
                ...(typeof item.postCount === 'number' &&
                Number.isSafeInteger(item.postCount) &&
                item.postCount > 0
                  ? { postCount: item.postCount }
                  : {}),
              },
            ];
          if (
            item.kind === 'follow_up' &&
            text(item.label) &&
            text(item.prompt)
          )
            return [
              {
                kind: 'follow_up',
                label: text(item.label).slice(0, 40),
                prompt: text(item.prompt).slice(0, 600),
              },
            ];
          return [];
        })
      : undefined,
    linkLabel: text(row.linkLabel) || undefined,
    author: {
      name: text(record(row.author).name),
      handle: text(record(row.author).handle),
      avatarUrl: safeUrl(record(row.author).avatarUrl),
    },
    media: Array.isArray(row.media)
      ? row.media.slice(0, CARD_MEDIA_MAX).flatMap((value, index) => {
          const item = record(value);
          return ['image', 'video', 'audio'].includes(text(item.kind))
            ? [
                {
                  id: text(item.id) || `media-${index}`,
                  kind: item.kind as 'image' | 'video' | 'audio',
                  url: safeUrl(item.url),
                  thumbnailUrl: safeUrl(item.thumbnailUrl),
                },
              ]
            : [];
        })
      : undefined,
    mediaKind: ['image', 'video', 'audio'].includes(text(row.mediaKind))
      ? (row.mediaKind as McpCard['mediaKind'])
      : undefined,
    attachments: Array.isArray(row.attachments)
      ? row.attachments.filter((kind): kind is 'image' | 'video' | 'audio' =>
          ['image', 'video', 'audio'].includes(text(kind)),
        )
      : undefined,
    hasAvatar: row.hasAvatar === true,
    facts: Array.isArray(row.facts)
      ? row.facts.slice(0, 12).flatMap((value) => {
          const item = record(value);
          return text(item.label) && text(item.value)
            ? [
                {
                  label: text(item.label),
                  value: text(item.value),
                  status: text(item.status) || undefined,
                  items: Array.isArray(item.items)
                    ? item.items.slice(0, 50).flatMap((entry) => {
                        const chip = record(entry);
                        return text(chip.label)
                          ? [
                              {
                                label: text(chip.label),
                                account: readAccount(
                                  chip.account,
                                  text(chip.platform),
                                ),
                                avatarUrl: safeUrl(chip.avatarUrl),
                                hasAvatar: chip.hasAvatar === true || undefined,
                                platform: text(chip.platform) || undefined,
                                status: text(chip.status) || undefined,
                              },
                            ]
                          : [];
                      })
                    : undefined,
                },
              ]
            : [];
        })
      : undefined,
    metrics: Array.isArray(row.metrics)
      ? row.metrics.slice(0, 6).flatMap((value) => {
          const item = record(value);
          const trend = record(item.trend);
          return text(item.label) && text(item.value)
            ? [
                {
                  label: text(item.label),
                  value: text(item.value),
                  isPrimary: item.isPrimary === true,
                  trend: ['up', 'down', 'flat'].includes(text(trend.direction))
                    ? {
                        direction: text(trend.direction) as
                          | 'up'
                          | 'down'
                          | 'flat',
                        label: text(trend.label),
                      }
                    : undefined,
                },
              ]
            : [];
        })
      : undefined,
    scheduleReview: readScheduleReview(row.scheduleReview),
    isPending: row.isPending === true,
    progress:
      typeof row.progress === 'number' && Number.isFinite(row.progress)
        ? Math.max(0, Math.min(100, row.progress))
        : undefined,
    stage: text(row.stage),
  };
}
function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? value
        .slice(0, REVIEW_LINES_MAX)
        .map((entry) => text(entry))
        .filter(Boolean)
    : [];
}
/** A post's lines on a scheduling review card, as the server drew them. */
function readScheduleReview(value: unknown): McpCardScheduleReview | undefined {
  const row = record(value);
  if (
    !text(row.approvalId) ||
    typeof row.index !== 'number' ||
    !Number.isSafeInteger(row.index)
  )
    return undefined;
  return {
    approvalId: text(row.approvalId),
    canLeaveOut: row.canLeaveOut === true,
    channels: (Array.isArray(row.channels) ? row.channels : []).map(
      (entry): McpCardScheduleReviewChannel => {
        const channel = record(entry);
        return {
          label: text(channel.label),
          scheduledAt: text(channel.scheduledAt),
          text: text(channel.text),
          timezone: text(channel.timezone),
        };
      },
    ),
    holds: strings(row.holds),
    index: row.index,
    scheduledAt: text(row.scheduledAt),
    settings: strings(row.settings),
    timezone: text(row.timezone),
  };
}
/**
 * A review card's Approve counts only the posts still in the batch, so the
 * person sees how many they schedule after leaving some out.
 */
function withLeftOutCount(
  item: McpCard,
  leftOut: readonly number[] | undefined,
): McpCard {
  if (!leftOut?.length || !item.actions) return item;
  return {
    ...item,
    actions: item.actions.map((action) =>
      action.kind === 'resolve_approval' &&
      action.decision === 'approve' &&
      action.postCount !== undefined
        ? {
            ...action,
            label: scheduleApproveLabel(action.postCount - leftOut.length),
          }
        : action,
    ),
  };
}
/** What the card tells the model after the person answers a scheduling review. */
function reviewOutcomeMessage(decision: McpApprovalDecision): string {
  if (decision === 'approve')
    return 'I approved the scheduling review card, and it scheduled the posts I kept. Do not schedule them again.';
  if (decision === 'request_changes')
    return 'I requested changes on the scheduling review card. Nothing was scheduled. Ask me what to change, revise the posts, then show a new review.';
  return 'I rejected the scheduling review card. Nothing was scheduled. Do not schedule these posts.';
}
function cards(value: unknown): McpCard[] {
  return Array.isArray(value)
    ? value
        .slice(0, CARDS_MAX)
        .map(card)
        .filter((item): item is McpCard => Boolean(item))
    : [];
}
function readOrganizations(
  value: unknown,
): McpOrganizationSwitcher | undefined {
  const switcher = record(value);
  if (!Array.isArray(switcher.choices)) return undefined;
  return {
    activeId: text(switcher.activeId),
    canSwitch: switcher.canSwitch === true,
    choices: switcher.choices.slice(0, 50).flatMap((entry) => {
      const choice = record(entry);
      return text(choice.id)
        ? [
            {
              id: text(choice.id),
              isActive: choice.isActive === true,
              label: text(choice.label) || 'Organization',
            },
          ]
        : [];
    }),
  };
}
function readView(result: unknown): McpCardView | undefined {
  const data = record(result);
  const view = record(record(data.structuredContent).genfeedCards);
  // Only a queued approval attaches cards to an error result.
  if (!Array.isArray(view.cards) || (data.isError && !view.isApproval))
    return undefined;
  const calendar = record(view.calendar);
  return {
    organizations: readOrganizations(view.organizations),
    cards: cards(view.cards),
    title: text(view.title) || 'Genfeed content',
    isCountHidden: view.isCountHidden === true,
    isApproval: view.isApproval === true,
    total:
      typeof view.total === 'number' && Number.isFinite(view.total)
        ? Math.max(0, view.total)
        : view.cards.length,
    layout: [
      'posts',
      'media',
      'calendar',
      'organizations',
      'versions',
    ].includes(text(view.layout))
      ? (view.layout as McpCardView['layout'])
      : 'cards',
    calendar: {
      days: Array.isArray(calendar.days)
        ? calendar.days.map((value) => {
            const day = record(value);
            return {
              date: text(day.date),
              isGap: day.isGap === true,
              posts: cards(day.posts),
            };
          })
        : [],
      draftsCount:
        typeof calendar.draftsCount === 'number'
          ? Math.max(0, calendar.draftsCount)
          : 0,
    },
  };
}
function formatDate(
  value: string,
  options?: Intl.DateTimeFormatOptions,
): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ''
    : date.toLocaleString(undefined, options);
}
function platformName(value: string): string {
  return formatPlatformLabel(value) || 'Post';
}
/** Brands as one compact list: logo, name and handle, and a select button. */
function BrandList({
  items,
  bridge,
  isActionPending,
  selectedId,
  onAction,
}: BrandListProps) {
  return (
    <Card padding={CardPadding.SM} className="brands col-span-full min-w-0">
      <ul className="flex flex-col divide-y divide-border">
        {items.map((item) => {
          const avatarUrl = trustedAvatarUrl(item.avatarUrl, bridge.origins);
          const handle = item.facts
            ?.find((fact) => fact.label === 'Handle')
            ?.value.replace(LEADING_AT_SIGN_PATTERN, '');
          const action = item.actions?.find(
            (candidate) => candidate.kind === 'select_brand',
          );
          const isSelected = Boolean(selectedId) && item.id === selectedId;
          return (
            <li
              key={item.id || item.title}
              className="flex min-w-0 items-center gap-3 py-2 first:pt-0 last:pb-0"
            >
              <BrandAvatar
                name={item.title}
                onLoadingStatusChange={() => bridge.resize()}
                size="md"
                src={avatarUrl}
              />
              <div className="min-w-0 flex-1">
                <Text as="p" size="sm" className="truncate font-medium">
                  {item.title}
                </Text>
                {(handle || item.description) && (
                  <Text as="p" size="xs" color="muted" className="truncate">
                    {[handle && `@${handle}`, item.description]
                      .filter(Boolean)
                      .join(' · ')}
                  </Text>
                )}
              </div>
              {item.status && item.status.toLowerCase() !== 'active' ? (
                <StatusText status={item.status} />
              ) : null}
              {action && (
                // ui-guard-allow:selection-button -- action button showing a state, not a choice group
                <Button
                  size={ButtonSize.SM}
                  variant={ButtonVariant.SECONDARY}
                  withWrapper={false}
                  isDisabled={isSelected || isActionPending}
                  ariaLabel={`${action.label} ${item.title}`}
                  onClick={() => onAction(action)}
                >
                  {isSelected ? 'Selected' : action.label}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
function usePendingCard(
  item: McpCard,
  bridge: PreviewBridge,
  onUpdate?: (current: McpCard) => void,
) {
  const [current, setCurrent] = useState(item);
  const currentRef = useRef(current);
  currentRef.current = current;
  // use-effect-audit: ignore polls the job status through the host bridge, aborting and clearing the timer on cleanup
  useEffect(() => {
    const abortController = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    setCurrent(item);
    function poll(next: McpCard) {
      if (abortController.signal.aborted || !next.isPending) return;
      if (!next.id) return;
      timer = setTimeout(() => {
        bridge
          .request('tools/call', {
            name: 'get_job_status',
            arguments: { jobId: next.id, organization: item.organization },
          })
          .then((result) => {
            if (abortController.signal.aborted) return;
            const fresh = readView(result)?.cards[0];
            if (!fresh) return poll(next);
            const updated = mergeFresh(item, next, fresh);
            flushSync(() => {
              setCurrent(updated);
              onUpdate?.(updated);
            });
            bridge.resize();
            poll(updated);
          })
          .catch(() => abortController.signal.aborted || poll(next));
      }, 5000);
    }
    poll(item);
    return () => {
      abortController.abort();
      clearTimeout(timer);
    };
  }, [item, bridge, onUpdate]);
  // A signed media link lasts minutes, but the card outlives it in the
  // conversation. Reading the asset again signs a fresh one.
  const refresh = useCallback(async (): Promise<McpCard | undefined> => {
    const updated = await readFreshCard(
      bridge,
      currentRef.current,
      item,
      readFirstCard,
    );
    if (!updated) return undefined;
    flushSync(() => {
      setCurrent(updated);
      onUpdate?.(updated);
    });
    bridge.resize();
    return updated;
  }, [bridge, item, onUpdate]);
  return { current, isUntrackable: !current.id, refresh };
}
function readFirstCard(result: unknown): McpCard | undefined {
  return readView(result)?.cards[0];
}
function MediaPreview({
  item,
  bridge,
  openImage,
  onError,
  isFill = false,
}: MediaPreviewProps) {
  const [loadedFrame, setLoadedFrame] = useState<{
    src: string;
    ratio: number;
  } | null>(null);
  const src =
    mediaUrl(item.url, bridge.origins) ||
    (item.kind === 'image'
      ? mediaUrl(item.thumbnailUrl, bridge.origins)
      : undefined);
  const aspectRatio = loadedFrame?.src === src ? loadedFrame?.ratio : undefined;
  if (!src) return null;
  if (item.kind === 'image')
    return (
      <Button
        variant={ButtonVariant.UNSTYLED}
        withWrapper={false}
        className={
          isFill ? 'zoom absolute inset-0 block size-full' : 'zoom block w-full'
        }
        ariaLabel={`Enlarge ${item.title || 'Generated image'}`}
        onClick={(event) => openImage(src, item.title, event.currentTarget)}
      >
        <Image
          src={src}
          alt={item.title || 'Generated image'}
          width={0}
          height={0}
          loading="lazy"
          fill={isFill}
          className={
            isFill
              ? 'object-cover'
              : 'mx-auto h-auto max-h-96 w-auto max-w-full rounded-lg object-contain outline-media'
          }
          onError={onError}
          onLoad={bridge.resize}
        />
      </Button>
    );
  if (item.kind === 'video')
    return (
      <div
        data-testid="media-frame"
        className={
          isFill ? 'absolute inset-0 size-full' : 'relative mx-auto w-full'
        }
        style={
          !isFill && aspectRatio
            ? { aspectRatio, maxWidth: `${24 * aspectRatio}rem` }
            : undefined
        }
      >
        <VideoPlayer
          onPlaybackError={onError}
          src={src}
          ariaLabel={item.title || 'Generated video'}
          onLoad={bridge.resize}
          mediaProps={{
            onError,
            poster: mediaUrl(item.thumbnailUrl, bridge.origins),
            onLoadedMetadata: (event) => {
              const video = event.currentTarget;
              if (!isFill && video.videoWidth && video.videoHeight) {
                setLoadedFrame({
                  src,
                  ratio: video.videoWidth / video.videoHeight,
                });
                bridge.resize();
              }
            },
          }}
          config={{
            controls: true,
            muted: false,
            loop: false,
            playsInline: true,
            autoPlay: false,
            preload: 'metadata',
          }}
          className={
            isFill || aspectRatio ? 'absolute inset-0 size-full' : 'max-w-full'
          }
          mediaClassName={
            isFill ? 'size-full object-cover' : 'size-full object-contain'
          }
        />
      </div>
    );
  if (item.kind === 'audio')
    return (
      <MediaPlayer
        variant="row"
        stopOnUnmount
        onError={onError}
        src={src}
        label={item.title || 'Audio'}
      />
    );
  return null;
}
function CardPreview({
  item,
  bridge,
  openImage,
  openArticle,
  selectedId,
  resolvedApprovals,
  leftOutPosts,
  followUpState,
  isActionPending = false,
  onAction,
  onToggleLeaveOut,
}: CardPreviewProps) {
  const { current, isUntrackable, refresh } = usePendingCard(item, bridge);
  const {
    hasError: failed,
    isReloading,
    onError: onMediaError,
    onReload,
  } = useMediaFailure(current, refresh, bridge.resize);
  const isJobFailed = ['failed', 'error', 'cancelled', 'canceled'].includes(
    current.status.toLowerCase(),
  );
  const isMedia = ['image', 'video', 'audio', 'media'].includes(current.kind);
  const source =
    mediaUrl(current.url, bridge.origins) ||
    (current.kind === 'image'
      ? mediaUrl(current.thumbnailUrl, bridge.origins)
      : undefined);
  const link =
    safeUrl(current.url) ||
    (current.kind === 'image' ? safeUrl(current.thumbnailUrl) : undefined);
  const title =
    current.title && current.title !== 'Post' ? current.title : undefined;
  const when = formatDate(current.date, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  const failedNotice = failed && (
    <div className="flex flex-wrap items-center gap-2">
      <Text as="p" size="sm" color="muted" className="notice">
        Preview unavailable. Open the media link to view it.
      </Text>
      <ReloadPreviewButton isReloading={isReloading} onReload={onReload} />
    </div>
  );
  const firstAction = current.actions?.[0];
  const approvalId =
    firstAction?.kind === 'resolve_approval' ? firstAction.approvalId : '';
  if (current.kind === 'summary')
    return (
      <SummaryCard
        item={withLeftOutCount(current, leftOutPosts?.[approvalId])}
        bridge={bridge}
        isActionPending={isActionPending}
        followUpState={followUpState}
        isSelected={Boolean(selectedId) && current.id === selectedId}
        onAction={onAction}
        resolvedDecision={
          approvalId ? resolvedApprovals?.[approvalId] : undefined
        }
        when={when}
      />
    );
  if (current.kind === 'post') {
    const avatarUrl = trustedAvatarUrl(
      current.author?.avatarUrl,
      bridge.origins,
    );
    const media =
      current.media ??
      (current.mediaUrl && current.mediaKind
        ? [
            {
              id: `${current.id}-media`,
              kind: current.mediaKind,
              url: current.mediaUrl,
            },
          ]
        : []);
    // A draft's date is when it was written; only a planned or live post shows it.
    const isTimed = ['scheduled', 'published'].includes(
      current.status.toLowerCase(),
    );
    const postedAt = isTimed
      ? formatDate(current.date, {
          month: 'short',
          day: 'numeric',
          hour: 'numeric',
          minute: '2-digit',
        })
      : '';
    const postStatus = presentStatus(current.status);
    return (
      <article className="post min-w-0 space-y-2">
        {title && (
          <Heading as="h2" size="sm">
            {title}
          </Heading>
        )}
        <PlatformPreview
          className="min-w-0"
          target={{
            id: current.id,
            platform: current.platform || 'social',
            caption: current.description,
            title,
            author: current.account
              ? {
                  avatarUrl: trustedAvatarUrl(
                    current.account.avatarUrl,
                    bridge.origins,
                  ),
                  handle: current.account.handle,
                  name: current.account.name,
                }
              : { ...current.author, avatarUrl },
            media: media.filter(
              (item): item is McpCardMedia & { kind: 'image' | 'video' } =>
                item.kind !== 'audio',
            ),
          }}
          statusLabel={
            postedAt
              ? `${postStatus.label} · ${postedAt}`
              : current.status
                ? postStatus.label
                : 'Preview'
          }
          statusTone={postStatus.variant}
          headerAction={
            link ? (
              <IconAction
                bridge={bridge}
                icon={<ExternalLink aria-hidden="true" />}
                label="Open published post"
                url={link}
              />
            ) : undefined
          }
          showValidation={false}
          renderMedia={(mediaItem) =>
            mediaUrl(mediaItem.url, bridge.origins) ||
            (mediaItem.kind === 'image' &&
              mediaUrl(mediaItem.thumbnailUrl, bridge.origins)) ? (
              <MediaPreview
                isFill
                item={{
                  ...current,
                  kind:
                    mediaItem.kind === 'video' ||
                    mediaItem.kind === 'short_video'
                      ? 'video'
                      : 'image',
                  title: title || platformName(current.platform),
                  url: mediaItem.url,
                  thumbnailUrl: mediaItem.thumbnailUrl,
                }}
                bridge={bridge}
                openImage={openImage}
                onError={onMediaError}
              />
            ) : (
              <Text as="p" size="xs" color="muted">
                Attachment preview unavailable
              </Text>
            )
          }
        />
        {current.scheduleReview && (
          <ScheduleReviewDetails
            review={current.scheduleReview}
            isActionPending={isActionPending}
            isLeftOut={Boolean(
              leftOutPosts?.[current.scheduleReview.approvalId]?.includes(
                current.scheduleReview.index,
              ),
            )}
            isResolved={Boolean(
              resolvedApprovals?.[current.scheduleReview.approvalId],
            )}
            onToggleLeaveOut={onToggleLeaveOut}
          />
        )}
        {media
          .filter((item) => item.kind === 'audio')
          .map((item) => (
            <MediaPreview
              key={item.id}
              item={{ ...current, kind: 'audio', url: item.url }}
              bridge={bridge}
              openImage={openImage}
              onError={onMediaError}
            />
          ))}
        {failedNotice}
      </article>
    );
  }
  if (current.kind === 'audio' && !current.isPending && !isJobFailed)
    return (
      <article className="media-card min-w-0">
        <Card data-testid="preview-card" padding={CardPadding.NONE}>
          <div className="relative">
            <MediaPlayer
              variant="tile"
              stopOnUnmount
              onError={onMediaError}
              src={source}
              label={current.title || 'Audio'}
              title={current.title || 'Audio'}
              meta={current.description}
              badge={
                <Badge icon={<Music aria-hidden="true" />} variant="secondary">
                  Audio
                </Badge>
              }
              className="w-full"
            />
            {link && (
              <div className="absolute top-1.5 right-1.5">
                <IconAction
                  bridge={bridge}
                  icon={<ExternalLink aria-hidden="true" />}
                  label="Open audio"
                  url={link}
                />
              </div>
            )}
          </div>
        </Card>
        {failedNotice}
      </article>
    );
  const isArticle = current.kind === 'article';
  const article = current.body || current.description;
  const headerControls = (
    <div className="flex h-5 items-center gap-1">
      {current.isPending ? (
        <StatusText status={current.status || 'processing'} />
      ) : current.status &&
        !(isMedia && current.status.toLowerCase() === 'completed') ? (
        <StatusText status={current.status} />
      ) : null}
      {isArticle && article ? (
        <IconAction
          bridge={bridge}
          icon={<BookOpen aria-hidden="true" />}
          label="Read the full article"
          onClick={(trigger) =>
            openArticle(current.title || 'Article', article, trigger)
          }
        />
      ) : null}
      {current.kind === 'image' && source && !current.isPending && !failed ? (
        <IconAction
          bridge={bridge}
          icon={<Maximize2 aria-hidden="true" />}
          label={`Expand ${current.title || 'image'}`}
          onClick={(trigger) => openImage(source, current.title, trigger)}
        />
      ) : null}
      {link ? (
        <IconAction
          bridge={bridge}
          icon={<ExternalLink aria-hidden="true" />}
          label={isMedia ? `Open ${current.kind}` : 'Open published content'}
          url={link}
        />
      ) : null}
    </div>
  );
  return (
    <article className={`${isMedia ? 'media-card' : 'content-card'} min-w-0`}>
      <Card
        data-testid="preview-card"
        label={title}
        labelAs="h2"
        isLabelWrapped
        gap={CardGap.SM}
        icon={
          !isMedia && current.platform ? (
            <PlatformBadge
              platform={current.platform}
              showLabel={false}
              size={ComponentSize.LG}
              variant="solid"
            />
          ) : undefined
        }
        headerAction={headerControls}
      >
        {current.isPending ? (
          <div className="pending flex flex-col gap-3">
            <Text
              as="p"
              role="status"
              aria-live="polite"
              size="xs"
              color="muted"
            >
              {current.stage || 'Generating'}
              {current.progress !== undefined && (
                <span className="ml-2 tabular-nums">{current.progress}%</span>
              )}
            </Text>
            {(!isUntrackable || current.progress !== undefined) && (
              <Progress
                isIndeterminate={
                  current.progress === undefined && !isUntrackable
                }
                value={current.progress}
                aria-label="Generation progress"
                className={`bar ${current.progress === undefined && !isUntrackable ? 'indeterminate' : ''}`}
              />
            )}
            <Text as="p" size="sm" color="muted" className="notice">
              {isUntrackable
                ? 'Status unavailable. Ask your assistant to check this job.'
                : 'This preview updates when the job finishes.'}
            </Text>
          </div>
        ) : isMedia && !failed && !isJobFailed ? (
          <div className="media-preview overflow-hidden rounded-lg bg-muted/40">
            {current.kind === 'media' ? (
              <Text as="p" size="sm" color="muted" className="p-3">
                No inline preview for this file.
              </Text>
            ) : source ? (
              <MediaPreview
                item={current}
                bridge={bridge}
                openImage={openImage}
                onError={onMediaError}
              />
            ) : (
              <Text as="p" size="sm" color="muted" className="p-3">
                Attachment preview unavailable
              </Text>
            )}
          </div>
        ) : null}
        {failedNotice}
        {isMedia ? (
          current.description &&
          !current.isPending && (
            <Text as="p" size="xs" color="muted" className="line-clamp-2">
              {current.description}
            </Text>
          )
        ) : isArticle ? (
          <Text
            as="p"
            size="sm"
            className="description line-clamp-4 whitespace-pre-wrap break-words"
          >
            {current.description}
          </Text>
        ) : (
          <Description content={current.description} bridge={bridge} />
        )}
        {!isMedia && when && (
          <Text size="xs" color="muted">
            {when}
          </Text>
        )}
        {isMedia && !current.isPending && isJobFailed && (
          <Text as="p" size="sm" color="muted" className="notice">
            This job did not produce a file. Ask for the job status again or
            start a new generation.
          </Text>
        )}
        {isMedia && !current.isPending && !failed && !isJobFailed ? (
          <FollowUpButtons
            actions={current.actions}
            isDisabled={Boolean(isActionPending)}
            state={followUpState}
            onAction={onAction}
            title={title ?? ''}
          />
        ) : null}
      </Card>
    </article>
  );
}
function VersionReviewItem({
  item,
  currentItem,
  onUpdate,
  bridge,
  openImage,
  followUpState,
  isActionPending = false,
  onAction,
}: VersionReviewItemProps) {
  const reportUpdate = useCallback(
    (current: McpCard) => onUpdate(item, current),
    [item, onUpdate],
  );
  const { current, isUntrackable, refresh } = usePendingCard(
    currentItem,
    bridge,
    reportUpdate,
  );
  const { hasError, isReloading, onError, onReload } = useMediaFailure(
    current,
    refresh,
    bridge.resize,
  );
  const hasFile = hasShowableMedia(current, bridge.origins);
  return (
    <VersionSplit
      current={current}
      followUpState={followUpState}
      isActionPending={isActionPending}
      hasFile={hasFile}
      hasMediaError={hasError}
      isReloading={isReloading}
      isUntrackable={isUntrackable}
      media={
        <MediaPreview
          item={current}
          bridge={bridge}
          openImage={openImage}
          onError={onError}
        />
      }
      onAction={onAction}
      onReload={onReload}
    />
  );
}
function Preview({ result, notice, bridge }: PreviewProps) {
  const [followUps, setFollowUps] = useState(restoreFollowUps);
  const followUpsRef = useRef(followUps);
  const [switched, setSwitched] = useState<McpCardView | undefined>();
  const [isSwitching, setIsSwitching] = useState(false);
  const [switchError, setSwitchError] = useState('');
  const [selectedBrandId, setSelectedBrandId] = useState('');
  const [pendingBrandId, setPendingBrandId] = useState('');
  const [resolvedApprovals, setResolvedApprovals] = useState<
    Record<string, McpApprovalDecision>
  >({});
  const [leftOutPosts, setLeftOutPosts] = useState<Record<string, number[]>>(
    {},
  );
  const isSelectingRef = useRef(false);
  const resultView = useMemo(() => readView(result), [result]);
  const view = switched ?? resultView;
  const [image, setImage] = useState<ImagePreview | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const closeButton = useRef<HTMLButtonElement | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: A new tool result closes the previous media dialog.
  useEffect(() => {
    if (image && bridge.displayModes.includes('fullscreen'))
      bridge
        .request('ui/request-display-mode', { mode: 'inline' })
        .catch(() => undefined);
    setImage(null);
    setSwitched(undefined);
    setSwitchError('');
    setSelectedBrandId('');
    setResolvedApprovals({});
    setLeftOutPosts({});
    bridge.resize();
  }, [result, bridge]);
  const days = localCalendarDays(view?.calendar?.days || []);
  const fallback =
    result === undefined
      ? 'Loading content…'
      : Array.isArray(record(result).content)
        ? (record(result).content as unknown[])
            .map((part) => {
              const row = record(part);
              return row.type === 'text' ? text(row.text) : '';
            })
            .filter(Boolean)
            .join('\n')
        : '';
  const emptyMessage =
    view && !notice && !view.cards.length && !days.length
      ? view.layout === 'calendar'
        ? 'No days in this calendar window.'
        : view.layout === 'organizations'
          ? 'No brands in this organization yet.'
          : 'No content found.'
      : '';
  function switchOrganization(organizationId: string) {
    if (!organizationId || organizationId === view?.organizations?.activeId)
      return;
    setIsSwitching(true);
    setSwitchError('');
    bridge
      .request('tools/call', {
        name: 'get_context',
        arguments: { action: 'organizations', organization: organizationId },
      })
      .then((next) => {
        const fresh = readView(next);
        if (fresh?.organizations) setSwitched(fresh);
        else setSwitchError('Could not switch organization.');
      })
      .catch((error: unknown) =>
        setSwitchError(
          error instanceof Error && error.message
            ? error.message
            : 'Could not switch organization.',
        ),
      )
      .finally(() => {
        setIsSwitching(false);
        bridge.resize();
      });
  }
  /** Leave a post of a review batch out of the approval, or put it back. */
  function toggleLeaveOut(approvalId: string, index: number) {
    if (isSelectingRef.current || resolvedApprovals[approvalId]) return;
    setLeftOutPosts((current) => {
      const leftOut = current[approvalId] ?? [];
      return {
        ...current,
        [approvalId]: leftOut.includes(index)
          ? leftOut.filter((entry) => entry !== index)
          : [...leftOut, index].sort((a, b) => a - b),
      };
    });
    bridge.resize();
  }
  function resolveApproval(
    action: Extract<McpCardAction, { kind: 'resolve_approval' }>,
  ) {
    if (isSelectingRef.current) return;
    // A review card names how many posts it covers; other approvals do not.
    const isScheduleReview = action.postCount !== undefined;
    const excludedIndexes =
      isScheduleReview && action.decision === 'approve'
        ? (leftOutPosts[action.approvalId] ?? [])
        : [];
    if (
      isScheduleReview &&
      action.postCount !== undefined &&
      excludedIndexes.length >= action.postCount
    ) {
      bridge.notify(
        'Every post is left out. Include at least one to schedule, or reject.',
      );
      return;
    }
    isSelectingRef.current = true;
    setPendingBrandId(action.approvalId);
    // With the proof from the pending result's `_meta`, both buttons answer
    // through `answer_approval`, a tool hosts hide from the model (#9754).
    // Without it, only a connection that lists `resolve_approval` can decline.
    const proof = text(
      record(record(result)._meta)[CARD_APPROVAL_PROOF_META_KEY],
    );
    bridge
      .request('tools/call', {
        name: proof ? 'answer_approval' : 'resolve_approval',
        arguments: {
          approvalId: action.approvalId,
          decision: action.decision,
          organization: action.organization,
          ...(excludedIndexes.length ? { excludedIndexes } : {}),
          ...(proof ? { [CARD_APPROVAL_PROOF_ARGUMENT]: proof } : {}),
        },
      })
      .then((outcome) => {
        const answer = record(outcome);
        if (answer.isError)
          throw new Error(text(record(answer.structuredContent).code));
        setResolvedApprovals((current) => ({
          ...current,
          [action.approvalId]: action.decision,
        }));
        // An approved action returns its own result: show it in place.
        const fresh =
          action.decision === 'approve' ? readView(outcome) : undefined;
        if (fresh?.cards.length) setSwitched(fresh);
        // The model asked for this review: tell it the outcome, so it neither
        // schedules the posts again nor waits on a card already answered.
        if (isScheduleReview)
          bridge
            .request('ui/message', {
              role: 'user',
              content: [
                {
                  type: 'text',
                  text: reviewOutcomeMessage(action.decision),
                },
              ],
            })
            .catch(() => undefined);
      })
      .catch((error: unknown) =>
        bridge.notify(
          error instanceof Error && error.message === 'approval_stale'
            ? 'These posts changed after this card was shown, so nothing was scheduled. Ask to review them again.'
            : error instanceof Error && error.message === 'scheduling_failed'
              ? 'Genfeed could not schedule any of these posts, so nothing was scheduled. Ask why to see the reason for each post.'
              : action.decision === 'approve'
                ? isScheduleReview
                  ? 'Genfeed did not schedule these posts. Nothing was scheduled; they are still waiting for review in Genfeed.'
                  : 'Genfeed did not approve the action. Only the member who asked for it, as an owner or admin, can approve it here. It is still waiting in Genfeed.'
                : 'This client could not answer the review. Review it in Genfeed instead.',
        ),
      )
      .finally(() => {
        isSelectingRef.current = false;
        setPendingBrandId('');
        bridge.resize();
      });
  }
  /** The button speaks for the person: its prompt goes into the conversation. */
  function sendFollowUp(
    action: Extract<McpCardAction, { kind: 'follow_up' }>,
    cardId: string,
  ) {
    if (isSelectingRef.current) return;
    const previous = followUpsRef.current.get(cardId);
    if (previous && previous.status !== 'failed') return;
    isSelectingRef.current = true;
    function update(status: FollowUpState['status']) {
      const next = new Map(followUpsRef.current);
      next.set(cardId, { status, prompt: action.prompt, label: action.label });
      followUpsRef.current = next;
      persistFollowUps(next);
      setFollowUps(next);
      bridge.resize();
    }
    update('pending');
    bridge
      .request('ui/message', {
        role: 'user',
        content: [{ type: 'text', text: action.prompt }],
      })
      .then((result) => {
        if (record(result).isError) throw new Error('blocked');
        update('accepted');
      })
      .catch((error: unknown) => {
        const isUnknown =
          error instanceof Error && error.name === 'HostResponseTimeout';
        update(isUnknown ? 'unknown' : 'failed');
      })
      .finally(() => {
        isSelectingRef.current = false;
      });
  }
  function runAction(action: McpCardAction, cardId = '') {
    if (action.kind === 'resolve_approval') {
      resolveApproval(action);
      return;
    }
    if (action.kind === 'follow_up') {
      sendFollowUp(action, cardId);
      return;
    }
    // One selection message per click, however fast the clicks come.
    if (isSelectingRef.current) return;
    isSelectingRef.current = true;
    setPendingBrandId(action.brandId);
    // The brand name is member-written text; the message names only the id.
    const message = `Use the brand with brandId ${action.brandId} for everything we do in this conversation. Pass that brandId to every tool that takes one.`;
    bridge
      .request('ui/message', {
        role: 'user',
        content: [{ type: 'text', text: message }],
      })
      .then((result) => {
        if (record(result).isError) throw new Error('blocked');
        setSelectedBrandId(action.brandId);
      })
      .catch(() =>
        bridge.notify(
          `This client could not send the selection. Tell your assistant: ${message}`,
        ),
      )
      .finally(() => {
        isSelectingRef.current = false;
        setPendingBrandId('');
      });
  }
  function openImage(src: string, title: string, trigger: HTMLElement) {
    returnFocus.current = trigger;
    setImage({ src, title, trigger });
    if (bridge.displayModes.includes('fullscreen'))
      bridge
        .request('ui/request-display-mode', { mode: 'fullscreen' })
        .catch(() => undefined);
  }
  function openArticle(title: string, content: string, trigger: HTMLElement) {
    returnFocus.current = trigger;
    setImage({ content, title, trigger });
    if (bridge.displayModes.includes('fullscreen'))
      bridge
        .request('ui/request-display-mode', { mode: 'fullscreen' })
        .catch(() => undefined);
  }
  function closeImage() {
    setImage(null);
    if (bridge.displayModes.includes('fullscreen'))
      bridge
        .request('ui/request-display-mode', { mode: 'inline' })
        .catch(() => undefined);
  }
  // One card carries its own header, so the view's title would only nest it.
  const isSingleCard =
    view?.layout === 'media' ||
    view?.layout === 'versions' ||
    (view !== undefined &&
      view.layout !== 'calendar' &&
      !view.organizations &&
      view.cards.length === 1 &&
      view.total <= 1);
  const isBrandList =
    view !== undefined &&
    view.cards.length > 0 &&
    view.cards.every((item) =>
      item.actions?.some((action) => action.kind === 'select_brand'),
    );
  return (
    <>
      <div className="p-3 sm:p-4">
        <header
          className={isSingleCard ? 'sr-only' : 'mb-3 flex items-center gap-2'}
        >
          <Heading as="h1" size="md" id="title">
            {view?.title || 'Genfeed content'}
          </Heading>
          {view &&
            ['cards', 'organizations', 'posts'].includes(view.layout) &&
            !view.isCountHidden &&
            view.total > 1 && <Badge value={view.total} variant="outline" />}
        </header>
        {view?.layout === 'calendar' && (
          <div
            id="summary"
            className="mb-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground"
          >
            <StatusText status="scheduled" label={`${view.total} scheduled`} />
            <StatusText
              status="needs_attention"
              label={`${days.filter((day) => !day.posts.length).length} open ${
                days.filter((day) => !day.posts.length).length === 1
                  ? 'day'
                  : 'days'
              }`}
            />
            <StatusText
              status="draft"
              label={`${view.calendar?.draftsCount || 0} ${
                (view.calendar?.draftsCount || 0) === 1 ? 'draft' : 'drafts'
              }`}
            />
          </div>
        )}
        {view?.organizations && (
          <OrganizationSwitcher
            error={switchError}
            isSwitching={isSwitching}
            onSwitch={switchOrganization}
            switcher={view.organizations}
          />
        )}
        {result === undefined && !view && !notice ? (
          <Card data-testid="loading-card" aria-busy="true" gap={CardGap.SM}>
            <div className="flex items-center gap-2">
              <Spinner
                size={ComponentSize.SM}
                ariaLabel="Waiting for the tool result"
              />
              <Text as="p" role="status" size="sm">
                Waiting for the tool result
              </Text>
            </div>
            <Skeleton className="h-24 w-full" aria-hidden="true" />
            <Text as="p" size="xs" color="muted">
              The status and preview will appear here as soon as they are
              available.
            </Text>
          </Card>
        ) : emptyMessage ? (
          <EmptyState title={emptyMessage} />
        ) : (
          <Text
            as="p"
            role="status"
            aria-live="polite"
            size="sm"
            color="muted"
            id="notice"
            className="whitespace-pre-wrap"
          >
            {notice ||
              (!view
                ? fallback ||
                  'No preview is available. The tool result remains available in the conversation.'
                : '')}
          </Text>
        )}
        <div
          id="cards"
          className={
            view?.layout === 'calendar'
              ? 'calendar grid grid-cols-[repeat(auto-fill,minmax(min(100%,320px),1fr))] gap-2'
              : `${view?.layout === 'posts' ? 'posts' : ''} grid grid-cols-[repeat(auto-fit,minmax(min(100%,320px),1fr))] gap-3`
          }
        >
          {view?.layout === 'versions' ? (
            <VersionsReview
              cards={view.cards}
              followUps={followUps}
              isActionPending={Boolean(pendingBrandId)}
              onAction={runAction}
              renderVersion={(version, currentItem, onUpdate) => (
                <VersionReviewItem
                  key={version.id}
                  item={version}
                  currentItem={currentItem}
                  onUpdate={onUpdate}
                  bridge={bridge}
                  openImage={openImage}
                  openArticle={openArticle}
                  followUpState={followUps.get(version.id)}
                  isActionPending={Boolean(pendingBrandId)}
                  onAction={(action) => runAction(action, version.id)}
                />
              )}
            />
          ) : isBrandList ? (
            <BrandList
              items={view?.cards ?? []}
              bridge={bridge}
              isActionPending={Boolean(pendingBrandId)}
              selectedId={selectedBrandId}
              onAction={runAction}
            />
          ) : view?.layout === 'calendar' ? (
            days.map((day) => (
              <section
                key={day.date}
                className="day min-w-0"
                aria-current={
                  day.date === localDayKey(new Date()) ? 'date' : undefined
                }
                aria-label={parseDay(day.date).toLocaleDateString(undefined, {
                  dateStyle: 'full',
                })}
              >
                <Card
                  labelAs="h2"
                  isLabelWrapped
                  isSelected={day.date === localDayKey(new Date())}
                  className={
                    day.date !== localDayKey(new Date()) && !day.posts.length
                      ? 'opacity-80'
                      : undefined
                  }
                  gap={CardGap.SM}
                  bodyClassName="min-h-24"
                  headerAction={
                    day.date === localDayKey(new Date()) ? (
                      <StatusText status="info" label="Today" />
                    ) : undefined
                  }
                  label={parseDay(day.date).toLocaleDateString(undefined, {
                    weekday: 'short',
                    day: 'numeric',
                    month: 'short',
                  })}
                >
                  {day.posts.length ? (
                    <ul className="flex flex-col divide-y divide-border">
                      {day.posts.map((post) => (
                        <li
                          key={post.id || `${post.date}-${post.description}`}
                          className="slot py-1 first:pt-0 last:pb-0"
                        >
                          <CalendarSlot origins={bridge.origins} post={post} />
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <Text size="xs" color="muted">
                      Nothing scheduled
                    </Text>
                  )}
                </Card>
              </section>
            ))
          ) : (
            view?.cards.map((item) => (
              <CardBoundary
                key={
                  item.id ||
                  `${item.kind}-${item.title}-${item.url || item.description}`
                }
                fallback={item.description || item.title}
              >
                <CardPreview
                  item={item}
                  bridge={bridge}
                  openImage={openImage}
                  openArticle={openArticle}
                  selectedId={selectedBrandId}
                  resolvedApprovals={resolvedApprovals}
                  leftOutPosts={leftOutPosts}
                  followUpState={followUps.get(item.id)}
                  isActionPending={Boolean(pendingBrandId)}
                  onAction={(action) => runAction(action, item.id)}
                  onToggleLeaveOut={toggleLeaveOut}
                />
              </CardBoundary>
            ))
          )}
        </div>
        <Text as="footer" size="xs" color="muted" id="footer" className="mt-3">
          {view && view.layout !== 'calendar' && view.total > view.cards.length
            ? `Showing ${view.cards.length} of ${view.total}. Ask for more or narrow your search.`
            : ''}
        </Text>
      </div>
      <Dialog
        open={image !== null}
        onOpenChange={(open) => {
          if (!open) closeImage();
        }}
      >
        <DialogContent
          aria-modal="true"
          showCloseButton={false}
          className={image?.content ? 'reader max-w-3xl' : 'lightbox max-w-4xl'}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            closeButton.current?.focus();
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            returnFocus.current?.focus();
          }}
        >
          <DialogTitle>{image?.title || 'Generated image'}</DialogTitle>
          <DialogBody>
            {image?.content ? (
              <Text
                as="p"
                size="sm"
                className="whitespace-pre-wrap break-words leading-relaxed"
              >
                {image.content}
              </Text>
            ) : image?.src ? (
              <Image
                src={image.src}
                alt={image.title}
                width={0}
                height={0}
                className="h-auto max-h-[75vh] w-auto max-w-full object-contain"
              />
            ) : null}
          </DialogBody>
          <DialogClose asChild>
            <Button
              ref={closeButton}
              withWrapper={false}
              variant={ButtonVariant.SECONDARY}
              className="close"
            >
              Close
            </Button>
          </DialogClose>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function mount(origins: readonly string[]) {
  const container = document.getElementById('app');
  if (!container) throw new Error('Missing preview root');
  const root = createRoot(container);
  const pending = new Map<number, PendingResponse>();
  let nextId = 1;
  let disposed = false;
  let initialized = false;
  let observer: ResizeObserver | undefined;
  let resizeFrame = 0;
  let latest: unknown;
  let notice = '';
  function send(message: Record<string, unknown>) {
    if (!disposed)
      window.parent.postMessage({ jsonrpc: '2.0', ...message }, '*');
  }
  function resize() {
    if (!initialized || disposed) return;
    cancelAnimationFrame(resizeFrame);
    resizeFrame = requestAnimationFrame(() =>
      send({
        method: 'ui/notifications/size-changed',
        params: {
          height: Math.ceil(document.body.getBoundingClientRect().height),
        },
      }),
    );
  }
  const bridge: PreviewBridge = {
    origins,
    displayModes: [],
    resize,
    request(method, params) {
      return new Promise((resolve, reject) => {
        const id = nextId++;
        const timer = setTimeout(() => {
          pending.delete(id);
          const error = new Error('The host did not respond.');
          error.name = 'HostResponseTimeout';
          reject(error);
        }, 10000);
        pending.set(id, { resolve, reject, timer });
        send({ id, method, params });
      });
    },
    notify(message) {
      notice = message;
      render();
    },
  };
  function render() {
    if (!disposed) {
      flushSync(() =>
        root.render(
          <NextIntlClientProvider
            locale="en"
            timeZone="UTC"
            messages={{ ui: { platformPreview: uiMessages.platformPreview } }}
          >
            <Preview result={latest} notice={notice} bridge={bridge} />
          </NextIntlClientProvider>,
        ),
      );
      resize();
    }
  }
  function applyContext(value: unknown) {
    const context = record(value);
    if (['light', 'dark'].includes(text(context.theme))) {
      document.body.dataset.theme = text(context.theme);
      document.documentElement.dataset.theme = text(context.theme);
      document.documentElement.style.colorScheme = text(context.theme);
    }
    if (Array.isArray(context.availableDisplayModes))
      bridge.displayModes = context.availableDisplayModes.filter(
        (mode): mode is string => typeof mode === 'string',
      );
  }
  function dispose() {
    disposed = true;
    observer?.disconnect();
    cancelAnimationFrame(resizeFrame);
    for (const media of document.querySelectorAll<HTMLMediaElement>(
      'video,audio',
    )) {
      media.pause();
      media.removeAttribute('src');
      media.load();
    }
    flushSync(() => root.unmount());
    for (const entry of pending.values()) {
      clearTimeout(entry.timer);
      entry.reject(new Error('View closed.'));
    }
    pending.clear();
    window.removeEventListener('message', onMessage);
  }
  function onMessage(event: MessageEvent<unknown>) {
    const message = record(event.data);
    if (event.source !== window.parent || message.jsonrpc !== '2.0' || disposed)
      return;
    if (
      typeof message.id === 'number' &&
      pending.has(message.id) &&
      !message.method
    ) {
      const entry = pending.get(message.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(message.id);
      if (message.error)
        entry.reject(new Error(text(record(message.error).message)));
      else entry.resolve(message.result);
      return;
    }
    if (message.method === 'ui/notifications/tool-result') {
      latest = message.params;
      notice = '';
      render();
    } else if (message.method === 'ui/notifications/tool-input') {
      if (latest === undefined) {
        notice = '';
        render();
      }
    } else if (message.method === 'ui/notifications/tool-cancelled') {
      latest = {};
      notice = 'Request cancelled.';
      render();
    } else if (message.method === 'ui/notifications/host-context-changed')
      applyContext(message.params);
    else if (message.method === 'ui/resource-teardown') {
      if (message.id !== undefined) send({ id: message.id, result: {} });
      dispose();
    } else if (message.method === 'ping' && message.id !== undefined)
      send({ id: message.id, result: {} });
    else if (typeof message.id === 'number' && message.method)
      send({
        id: message.id,
        error: { code: -32601, message: 'Method not supported' },
      });
  }
  render();
  window.addEventListener('message', onMessage);
  bridge
    .request('ui/initialize', {
      appInfo: { name: 'Genfeed content cards', version: '5.0.0' },
      appCapabilities: { availableDisplayModes: ['inline', 'fullscreen'] },
      protocolVersion: '2026-01-26',
    })
    .then((result) => {
      if (disposed) return;
      applyContext(record(result).hostContext);
      initialized = true;
      send({ method: 'ui/notifications/initialized', params: {} });
      if (typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(resize);
        observer.observe(document.body);
      }
      document.fonts?.ready.then(resize);
      resize();
    })
    .catch(() => {
      if (!disposed)
        bridge.notify(
          'This client could not initialize the preview. Use the tool result in the conversation.',
        );
    });
}
