'use client';

import {
  ButtonVariant,
  formatEnumLabel,
  PageScope,
  Platform,
  PostCategory,
  PostStatus,
} from '@genfeedai/contracts';
import { areDerivedMetricsPermitted } from '@genfeedai/contracts/analytics';
import type { IIngredient, IPost } from '@genfeedai/contracts/interfaces';
import { formatMinutesSeconds } from '@helpers/formatting/duration/duration.helper';
import { formatNumberWithCommas } from '@helpers/formatting/format/format.helper';
import type { TableColumn } from '@props/ui/display/table.props';
import { EnvironmentService } from '@services/core/environment.service';
import HtmlContent from '@ui/display/html-content/HtmlContent';
import PlatformBadge from '@ui/display/platform-badge/PlatformBadge';
import TableDateCell from '@ui/display/table/TableDateCell';
import DropdownStatus from '@ui/dropdowns/status/DropdownStatus';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import { MetaLine } from '@ui/typography/meta-line';
import Image from 'next/image';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import ReleaseTargetStateBadge from '@/features/posts/shared/ReleaseTargetStateBadge';
import EvalCell from './EvalCell';

export type BuildPostsTableColumnsParams = {
  scope: PageScope | undefined;
  browserTimezone: string;
  hasPublicPosts: boolean;
  onEvaluated: (postId: string, score: number) => void;
  onOpenIngredient: (ingredient: IIngredient) => void;
  onStatusChanged: () => void;
  translate: (key: string) => string;
};

function getDimensions(ingredient?: IIngredient): string {
  if (!ingredient) {
    return '';
  }
  const width = ingredient.metadataWidth;
  const height = ingredient.metadataHeight;
  if (!width || !height) {
    return '';
  }
  return `${width}×${height}`;
}

export function buildPostsTableColumns({
  scope,
  browserTimezone,
  hasPublicPosts,
  onEvaluated,
  onOpenIngredient,
  onStatusChanged,
  translate,
}: BuildPostsTableColumnsParams): TableColumn<IPost>[] {
  return [
    {
      className: 'w-20',
      header: '',
      key: 'thumbnail',
      render: (post: IPost) => {
        const ingredient = post.ingredients?.[0] as IIngredient;
        return (
          <Button
            variant={ButtonVariant.UNSTYLED}
            withWrapper={false}
            className="relative w-16 aspect-video overflow-hidden bg-background cursor-pointer hover:opacity-80 transition-opacity"
            aria-label={translate('viewIngredient')}
            onClick={(e) => {
              e.stopPropagation();
              if (ingredient) {
                onOpenIngredient(ingredient);
              }
            }}
          >
            {ingredient ? (
              <IngredientThumbnail
                alt={ingredient.metadataLabel || 'Thumbnail'}
                className="object-cover"
                ingredient={ingredient}
                sizes="64px"
              />
            ) : (
              <Image
                src={`${EnvironmentService.assetsEndpoint}/placeholders/square.jpg`}
                alt=""
                width={64}
                height={36}
                className="object-cover w-full h-full"
              />
            )}
          </Button>
        );
      },
    },
    {
      className: 'max-w-md',
      header: translate('content'),
      key: 'content',
      render: (post: IPost) => {
        const ingredient = post.ingredients?.[0] as IIngredient;
        const isVideo = post.category === PostCategory.VIDEO;
        const isTweet = post.platform === Platform.TWITTER;

        return (
          <div>
            <div className="font-semibold text-foreground">
              {isTweet && post.description ? (
                <HtmlContent
                  content={post.description}
                  className="line-clamp-1"
                />
              ) : ingredient ? (
                <Button
                  variant={ButtonVariant.UNSTYLED}
                  withWrapper={false}
                  className="truncate cursor-pointer hover:text-primary transition-colors"
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenIngredient(ingredient);
                  }}
                >
                  {ingredient.metadataLabel || translate('untitled')}
                </Button>
              ) : (
                <span className="truncate">{translate('untitled')}</span>
              )}
            </div>

            <MetaLine
              as="div"
              className="mt-1 flex items-center gap-2"
              items={[
                <span key="category">{formatEnumLabel(post.category)}</span>,
                getDimensions(ingredient) ? (
                  <span key="dimensions">{getDimensions(ingredient)}</span>
                ) : null,
                isVideo && ingredient?.metadataDuration ? (
                  <span key="duration">
                    {formatMinutesSeconds(ingredient.metadataDuration)}
                  </span>
                ) : null,
              ]}
            />
          </div>
        );
      },
    },
    {
      header: translate('platform'),
      key: 'platform',
      render: (post: IPost) =>
        post.platform ? <PlatformBadge platform={post.platform} /> : '-',
    },
    {
      header: translate('status'),
      key: 'status',
      render: (post: IPost) => {
        // A provider draft is stored as published; it is not editable here.
        if (post.isProviderDraft) {
          return (
            <ReleaseTargetStateBadge
              executionState={post.targetExecutionState}
              isProviderDraft
              platform={post.platform}
            />
          );
        }

        // There is no status left to change on a post its network lost.
        if (post.removedFromPlatformAt) {
          return (
            <ReleaseTargetStateBadge
              executionState={post.targetExecutionState}
              platform={post.platform}
              removedFromPlatformAt={post.removedFromPlatformAt}
            />
          );
        }

        const editableStatuses = [
          PostStatus.DRAFT,
          PostStatus.SCHEDULED,
          PostStatus.UNLISTED,
          PostStatus.PRIVATE,
          PostStatus.PUBLIC,
        ];

        const isEditable = editableStatuses.includes(post.status as PostStatus);

        if (isEditable) {
          // Use DropdownStatus for editable posts
          const dropdown = (
            <DropdownStatus
              entity={post}
              onStatusChange={() => {
                // Refresh posts list after status change
                onStatusChanged();
              }}
            />
          );
          return post.isConvertingVideo ? (
            <div className="flex flex-wrap items-center gap-2">
              {dropdown}
              <ReleaseTargetStateBadge
                executionState={post.targetExecutionState}
                isConvertingVideo
              />
            </div>
          ) : (
            dropdown
          );
        }

        // Use static Badge for non-editable statuses (PENDING, PROCESSING, FAILED)
        const displayStatus =
          post.status === PostStatus.UNLISTED ? 'UNLISTED' : post.status;
        const badge = (
          <Badge shape="text" status={post.status}>
            {displayStatus}
          </Badge>
        );
        // The reason a post failed is the badge's tooltip, like any status.
        return post.status === PostStatus.FAILED &&
          post.targetError?.message ? (
          <SimpleTooltip label={post.targetError.message}>
            <span className="inline-flex">{badge}</span>
          </SimpleTooltip>
        ) : (
          badge
        );
      },
    },
    {
      className: 'text-xs',
      header: translate('scheduled'),
      key: 'scheduledDate',
      render: (p: IPost) => (
        <TableDateCell timeZone={browserTimezone} value={p.scheduledDate} />
      ),
    },
    // Eval column - hidden in Analytics app
    ...(scope !== PageScope.ANALYTICS
      ? [
          {
            className: 'text-center w-20',
            header: translate('eval'),
            key: 'evalScore',
            render: (post: IPost) => (
              <EvalCell post={post} onEvaluated={onEvaluated} />
            ),
          },
        ]
      : []),
    ...(hasPublicPosts
      ? [
          {
            className: 'text-right',
            header: translate('views'),
            key: 'views',
            render: (post: IPost) => (
              <span className="font-mono">
                {formatNumberWithCommas(post.totalViews || 0)}
              </span>
            ),
          },
          {
            className: 'text-right',
            header: translate('likes'),
            key: 'likes',
            render: (post: IPost) => (
              <span className="font-mono">
                {formatNumberWithCommas(post.totalLikes || 0)}
              </span>
            ),
          },
          {
            className: 'text-right',
            header: translate('comments'),
            key: 'comments',
            render: (post: IPost) => (
              <span className="font-mono">
                {formatNumberWithCommas(post.totalComments || 0)}
              </span>
            ),
          },
          {
            className: 'text-right',
            header: translate('engRate'),
            key: 'engagement',
            render: (post: IPost) => (
              <span className="font-mono">
                {areDerivedMetricsPermitted(post.platform)
                  ? `${(post.avgEngagementRate || 0).toFixed(1)}%`
                  : '—'}
              </span>
            ),
          },
        ]
      : []),
  ];
}
