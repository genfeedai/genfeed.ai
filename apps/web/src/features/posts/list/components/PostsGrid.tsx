'use client';
import {
  ButtonSize,
  ButtonVariant,
  CardGap,
  Platform,
  PostStatus,
} from '@genfeedai/contracts';
import { EMPTY_STATES } from '@genfeedai/contracts/constants';
import type { IIngredient, IPost } from '@genfeedai/contracts/interfaces';
import {
  getPostsPlatformLabel,
  getPublishingPostHref,
} from '@helpers/content/posts.helper';
import { cn } from '@helpers/formatting/cn/cn.util';
import {
  formatDateInTimezone,
  getBrowserTimezone,
} from '@helpers/formatting/timezone/timezone.helper';
import { stripHtmlToSingleLine } from '@helpers/security/strip-html.helper';
import { getPlatformIconComponent } from '@helpers/ui/platform-icon/platform-icon.helper';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import { Badge } from '@ui/primitives/badge';
import { Button, Button as PrimitiveButton } from '@ui/primitives/button';
import { buttonVariants } from '@ui/primitives/button.variants';
import { Checkbox } from '@ui/primitives/checkbox';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import { EmptyState } from '@ui/primitives/empty-state';
import { InlineMessage } from '@ui/primitives/inline-message';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { Text } from '@ui/typography/text';
import { Copy, Ellipsis, ExternalLink } from 'lucide-react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { memo, useMemo } from 'react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import ReleaseTargetStateBadge from '@/features/posts/shared/ReleaseTargetStateBadge';
import EvalCell from './EvalCell';

export interface PostCardAction {
  key: string;
  icon: ReactNode | ((post: IPost) => ReactNode);
  label: string | ((post: IPost) => string);
  onClick: (post: IPost) => void;
  destructive?: boolean;
  isVisible?: (post: IPost) => boolean;
}

const EvalGridCell = memo(EvalCell);

/**
 * The attached media a card draws. An ingredient with a media grant is kept
 * even while the grant is still pending, so its thumbnail can refresh it.
 */
function getPostMedia(post: IPost): IIngredient[] {
  return (post.ingredients ?? [])
    .filter(
      (ingredient) =>
        ingredient.mediaDelivery?.state === 'PENDING' ||
        Boolean(
          ingredient.cdnUrl ||
            ingredient.thumbnailUrl ||
            ingredient.ingredientUrl,
        ),
    )
    .slice(0, 4);
}

function getStatusPresentation(
  status: string,
  translateStatus: (key: string) => string,
): {
  canonicalStatus: string;
  label: string;
  variant: 'success' | 'info' | 'warning' | 'destructive' | 'secondary';
} {
  switch (status.toLowerCase()) {
    case PostStatus.PUBLIC:
      return {
        canonicalStatus: 'published',
        label: translateStatus('public'),
        variant: 'success',
      };
    case PostStatus.SCHEDULED:
      return {
        canonicalStatus: 'scheduled',
        label: translateStatus('scheduled'),
        variant: 'info',
      };
    case PostStatus.PROCESSING:
      return {
        canonicalStatus: 'processing',
        label: translateStatus('processing'),
        variant: 'info',
      };
    case PostStatus.PENDING:
      return {
        canonicalStatus: 'pending',
        label: translateStatus('pending'),
        variant: 'warning',
      };
    case PostStatus.FAILED:
      return {
        canonicalStatus: 'failed',
        label: translateStatus('failed'),
        variant: 'destructive',
      };
    case PostStatus.DRAFT:
      return {
        canonicalStatus: 'planned',
        label: translateStatus('draft'),
        variant: 'warning',
      };
    default:
      return {
        canonicalStatus: 'planned',
        label: status,
        variant: 'secondary',
      };
  }
}

function getPostTitle(post: IPost): string {
  const plainDescription = stripHtmlToSingleLine(post.description);

  if (post.label?.trim()) {
    return post.label.trim();
  }

  if (!plainDescription) {
    return 'Untitled';
  }

  if (plainDescription.length <= 90) {
    return plainDescription;
  }

  return `${plainDescription.slice(0, 87).trimEnd()}...`;
}

function getPostPreview(post: IPost): string {
  const plainDescription = stripHtmlToSingleLine(post.description);

  if (!plainDescription) {
    return 'No post copy yet.';
  }

  return plainDescription;
}

interface PostsGridProps {
  posts: IPost[];
  view?: 'list' | 'grid';
  onPostEvaluated: (postId: string, score: number) => void;
  primaryAction?: PostCardAction;
  onOpenPostDetail?: (post: IPost) => void;
  secondaryActions?: PostCardAction[];
  /** With `onToggleSelect`, each card carries a checkbox for bulk actions. */
  selectedIds?: ReadonlySet<string>;
  onToggleSelect?: (post: IPost) => void;
}

const PostsGrid = memo(
  function PostsGrid({
    posts,
    view = 'grid',
    onPostEvaluated,
    primaryAction,
    onOpenPostDetail,
    secondaryActions = [],
    selectedIds,
    onToggleSelect,
  }: PostsGridProps) {
    const translateText = useTranslations('pages.posts.list.gridCards');
    const translateStatus = useTranslations('pages.posts.list.admin.status');

    const translate = useTranslations('ui.postRemoval');
    const { href } = useOrgUrl();
    const browserTimezone = useMemo(() => getBrowserTimezone(), []);

    if (posts.length === 0) {
      return <EmptyState surface="card" title={EMPTY_STATES.POSTS_FOUND} />;
    }

    return (
      <div className="@container" data-post-view={view}>
        <div
          className={
            view === 'grid'
              ? 'grid grid-cols-1 gap-4 @[40rem]:grid-cols-2 @[60rem]:grid-cols-3'
              : 'flex flex-col gap-3'
          }
        >
          {posts.map((post) => {
            const PlatformIcon = post.platform
              ? (getPlatformIconComponent(post.platform) ?? Copy)
              : Copy;
            const platformLabel = post.platform
              ? getPostsPlatformLabel(post.platform)
              : 'Post';
            const title = getPostTitle(post);
            const heading = (
              <>
                <div className="flex size-10 flex-shrink-0 items-center justify-center rounded-md border border-border bg-card text-muted-foreground">
                  <PlatformIcon className="size-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="line-clamp-2 text-base font-semibold text-foreground">
                    {title}
                  </h3>
                  <Text as="p" variant="eyebrow" size="xs" className="mt-1">
                    {platformLabel}
                  </Text>
                </div>
              </>
            );
            const preview = getPostPreview(post);
            const media = getPostMedia(post);
            const statusPresentation = getStatusPresentation(
              post.status,
              translateStatus,
            );
            const retryAction =
              post.status === PostStatus.FAILED
                ? secondaryActions.find(
                    (action) =>
                      action.key === 'retry' &&
                      (!action.isVisible || action.isVisible(post)),
                  )
                : undefined;
            const visiblePrimaryAction =
              retryAction ??
              (primaryAction &&
              (!primaryAction.isVisible || primaryAction.isVisible(post))
                ? primaryAction
                : null);
            const visibleSecondaryActions = [
              ...(retryAction &&
              primaryAction &&
              (!primaryAction.isVisible || primaryAction.isVisible(post))
                ? [primaryAction]
                : []),
              ...secondaryActions,
            ].filter(
              (action) =>
                action.key !== visiblePrimaryAction?.key &&
                action.key !== 'open-platform' &&
                (!action.isVisible || action.isVisible(post)),
            );
            const primaryActionIcon =
              visiblePrimaryAction &&
              (typeof visiblePrimaryAction.icon === 'function'
                ? visiblePrimaryAction.icon(post)
                : visiblePrimaryAction.icon);
            const primaryActionLabel =
              visiblePrimaryAction &&
              (typeof visiblePrimaryAction.label === 'function'
                ? visiblePrimaryAction.label(post)
                : visiblePrimaryAction.label);

            return (
              <Card
                key={post.id}
                isInteractive
                className="group text-left"
                gap={view === 'list' ? CardGap.MD : CardGap.NONE}
                bodyClassName={
                  view === 'list' ? 'sm:flex-row sm:items-center' : undefined
                }
              >
                <div className="flex min-w-0 flex-1 items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    {onToggleSelect ? (
                      <Checkbox
                        aria-label={translate('selectPost')}
                        className="mt-3"
                        isChecked={selectedIds?.has(post.id) ?? false}
                        name={`select-${post.id}`}
                        onCheckedChange={() => onToggleSelect(post)}
                      />
                    ) : null}
                    {onOpenPostDetail ? (
                      <Button
                        className="flex min-w-0 items-start gap-3 text-left"
                        onClick={() => onOpenPostDetail(post)}
                        type="button"
                        variant={ButtonVariant.UNSTYLED}
                        withWrapper={false}
                      >
                        {heading}
                      </Button>
                    ) : (
                      <Link
                        className="flex min-w-0 items-start gap-3 text-left"
                        href={href(getPublishingPostHref(post.id))}
                      >
                        {heading}
                      </Link>
                    )}
                  </div>

                  {
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <PrimitiveButton
                          className={cn(
                            buttonVariants({
                              size: ButtonSize.ICON,
                              variant: ButtonVariant.GHOST,
                            }),
                            'h-8 w-8 rounded-full border border-border bg-card text-muted-foreground hover:bg-hover hover:text-foreground',
                          )}
                          aria-label={translateText('morePostActions')}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <Ellipsis className="size-4" />
                        </PrimitiveButton>
                      </DropdownMenuTrigger>

                      <DropdownMenuContent
                        align="end"
                        onClick={(event) => event.stopPropagation()}
                      >
                        <EvalGridCell
                          presentation="menu"
                          post={post}
                          onEvaluated={onPostEvaluated}
                        />
                        {post.platformUrl && !post.removedFromPlatformAt && (
                          <DropdownMenuItem asChild>
                            <a
                              href={post.platformUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              <ExternalLink className="size-4" />
                              {post.isProviderDraft
                                ? 'Open draft'
                                : post.platform === Platform.TWITTER
                                  ? 'View on X'
                                  : 'View post'}
                            </a>
                          </DropdownMenuItem>
                        )}
                        {visibleSecondaryActions.map((action) => {
                          const label =
                            typeof action.label === 'function'
                              ? action.label(post)
                              : action.label;
                          const icon =
                            typeof action.icon === 'function'
                              ? action.icon(post)
                              : action.icon;

                          return (
                            <DropdownMenuItem
                              key={action.key}
                              className={cn(
                                action.destructive &&
                                  'text-destructive focus:text-destructive',
                              )}
                              onSelect={() => action.onClick(post)}
                            >
                              {icon}
                              <span>{label}</span>
                            </DropdownMenuItem>
                          );
                        })}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  }
                </div>

                {view === 'grid' && media.length > 0 && (
                  <div
                    className={cn(
                      'mt-4 grid aspect-[16/9] overflow-hidden rounded-lg bg-muted',
                      media.length > 1 && 'grid-cols-2',
                    )}
                  >
                    {media.map((ingredient, index) => (
                      <div
                        key={`${post.id}-${ingredient.id}`}
                        className={cn(
                          'relative min-h-0 overflow-hidden',
                          media.length === 3 && index === 0 && 'row-span-2',
                        )}
                      >
                        <IngredientThumbnail
                          alt={
                            ingredient.metadataLabel ||
                            `${title} media ${index + 1}`
                          }
                          className="object-cover"
                          ingredient={ingredient}
                          sizes="(max-width: 768px) 100vw, 33vw"
                        />
                      </div>
                    ))}
                  </div>
                )}

                {view === 'grid' && (
                  <p className="mt-4 line-clamp-4 min-h-[5rem] text-sm leading-6 text-foreground/80">
                    {preview}
                  </p>
                )}

                {post.status === PostStatus.FAILED &&
                  post.targetError?.message && (
                    <SimpleTooltip label={post.targetError.message}>
                      <InlineMessage
                        className="mt-3 truncate"
                        role="none"
                        size="xs"
                        tone="error"
                      >
                        {post.targetError.message}
                      </InlineMessage>
                    </SimpleTooltip>
                  )}

                <div
                  className={
                    view === 'grid'
                      ? 'mt-4 flex flex-wrap items-center gap-2'
                      : 'flex shrink-0 flex-wrap items-center gap-2'
                  }
                >
                  {post.isProviderDraft ? (
                    <ReleaseTargetStateBadge
                      executionState={post.targetExecutionState}
                      isProviderDraft
                      platform={post.platform}
                    />
                  ) : post.removedFromPlatformAt ? (
                    <ReleaseTargetStateBadge
                      executionState={post.targetExecutionState}
                      platform={post.platform}
                      removedFromPlatformAt={post.removedFromPlatformAt}
                    />
                  ) : post.isConvertingVideo ? (
                    <ReleaseTargetStateBadge
                      executionState={post.targetExecutionState}
                      isConvertingVideo
                    />
                  ) : (
                    <Badge
                      shape="text"
                      status={statusPresentation.canonicalStatus}
                      variant={statusPresentation.variant}
                    >
                      {statusPresentation.label}
                    </Badge>
                  )}

                  {post.scheduledDate && (
                    <Badge variant="secondary">
                      {formatDateInTimezone(
                        post.scheduledDate,
                        browserTimezone,
                        'short',
                      )}
                    </Badge>
                  )}

                  {visiblePrimaryAction && (
                    <Button
                      variant={ButtonVariant.SECONDARY}
                      size={ButtonSize.SM}
                      onClick={(event) => {
                        event.stopPropagation();
                        visiblePrimaryAction.onClick(post);
                      }}
                      icon={primaryActionIcon}
                    >
                      {primaryActionLabel}
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      </div>
    );
  },
  (prevProps, nextProps) => {
    if (prevProps.view !== nextProps.view) return false;
    if (prevProps.posts.length !== nextProps.posts.length) {
      return false;
    }
    if (prevProps.posts !== nextProps.posts) {
      const prevIds = new Set(prevProps.posts.map((post) => post.id));
      const nextIds = new Set(nextProps.posts.map((post) => post.id));
      if (prevIds.size !== nextIds.size) {
        return false;
      }
      for (const id of prevIds) {
        if (!nextIds.has(id)) {
          return false;
        }
      }
      for (let index = 0; index < prevProps.posts.length; index += 1) {
        if (prevProps.posts[index] !== nextProps.posts[index]) {
          const previousPost = prevProps.posts[index];
          const nextPost = nextProps.posts[index];
          if (
            previousPost.id !== nextPost.id ||
            previousPost.status !== nextPost.status ||
            previousPost.isProviderDraft !== nextPost.isProviderDraft ||
            previousPost.removedFromPlatformAt !==
              nextPost.removedFromPlatformAt ||
            previousPost.evalScore !== nextPost.evalScore ||
            previousPost.description !== nextPost.description ||
            previousPost.ingredients !== nextPost.ingredients ||
            previousPost.label !== nextPost.label ||
            previousPost.platformUrl !== nextPost.platformUrl ||
            previousPost.scheduledDate !== nextPost.scheduledDate
          ) {
            return false;
          }
        }
      }
    }
    if (prevProps.primaryAction !== nextProps.primaryAction) {
      return false;
    }
    if (prevProps.secondaryActions !== nextProps.secondaryActions) {
      return false;
    }
    if (prevProps.onPostEvaluated !== nextProps.onPostEvaluated) {
      return false;
    }
    // Each card renders either a Button bound to this callback or a Link when
    // it is absent, so skipping the re-render keeps a stale handler — or the
    // wrong element entirely.
    if (prevProps.onOpenPostDetail !== nextProps.onOpenPostDetail) {
      return false;
    }

    return true;
  },
);

export default PostsGrid;
