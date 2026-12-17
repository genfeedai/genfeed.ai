'use client';

import { PageScope, PostStatus } from '@genfeedai/contracts';
import { ACCOUNT_GENERATION_POST_SOURCE } from '@genfeedai/contracts/constants';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { publishRecovery } from '@helpers/publisher/publish-recovery.helper';
import type { PostCardAction } from '@/features/posts/list/components/PostsGrid';
import { postCardIcons } from '@/features/posts/list/components/posts-grid.helpers';

export type BuildPostsCardActionsParams = {
  scope: PageScope | undefined;
  editableStatuses: PostStatus[];
  onEdit: (post: IPost) => void;
  onDelete: (post: IPost) => void;
  onRemix: (post: IPost) => void;
  onRepurpose: (post: IPost) => void;
  onTranslate: (post: IPost) => void;
  onRewriteWithAgent?: (post: IPost) => void;
  onRetry: (post: IPost) => void;
  onSuggestScheduleWithAgent?: (post: IPost) => void;
  onViewIngredient: (post: IPost) => void;
  onOpenPlatformUrl: (post: IPost) => void;
  translate: (key: string) => string;
};

export type PostsCardActions = {
  primaryCardAction: PostCardAction | undefined;
  secondaryCardActions: PostCardAction[];
};

export function buildPostsCardActions({
  scope,
  editableStatuses,
  onEdit,
  onDelete,
  onRemix,
  onRepurpose,
  onTranslate,
  onRewriteWithAgent,
  onRetry,
  onSuggestScheduleWithAgent,
  onViewIngredient,
  onOpenPlatformUrl,
  translate,
}: BuildPostsCardActionsParams): PostsCardActions {
  const primaryCardAction: PostCardAction | undefined =
    scope === PageScope.SUPERADMIN
      ? undefined
      : {
          icon: postCardIcons.edit,
          isVisible: (post: IPost) =>
            editableStatuses.includes(post.status as PostStatus),
          key: 'edit',
          label: translate('editPost'),
          onClick: onEdit,
        };

  const secondaryCardActions: PostCardAction[] =
    scope !== PageScope.SUPERADMIN
      ? [
          ...(onRewriteWithAgent
            ? [
                {
                  icon: postCardIcons.rewriteWithAgent,
                  isVisible: (post: IPost) => post.status !== PostStatus.PUBLIC,
                  key: 'rewrite-with-agent',
                  label: translate('rewriteCaptionWithAgent'),
                  onClick: onRewriteWithAgent,
                } satisfies PostCardAction,
              ]
            : []),
          ...(onSuggestScheduleWithAgent
            ? [
                {
                  icon: postCardIcons.suggestScheduleWithAgent,
                  isVisible: (post: IPost) => post.status !== PostStatus.PUBLIC,
                  key: 'suggest-schedule-with-agent',
                  label: translate('suggestScheduleWithAgent'),
                  onClick: onSuggestScheduleWithAgent,
                } satisfies PostCardAction,
              ]
            : []),
          {
            icon: postCardIcons.retry,
            isVisible: (post: IPost) =>
              post.status === PostStatus.FAILED &&
              (post.source === ACCOUNT_GENERATION_POST_SOURCE ||
                !publishRecovery(post.targetError)),
            key: 'retry',
            label: (post: IPost) =>
              post.source === ACCOUNT_GENERATION_POST_SOURCE
                ? 'Retry generation'
                : 'Retry publishing',
            onClick: onRetry,
          },
          {
            icon: postCardIcons.viewIngredient,
            isVisible: (post: IPost) =>
              Boolean(post.ingredients?.length) &&
              post.status !== PostStatus.PUBLIC,
            key: 'view-ingredient',
            label: translate('viewIngredient'),
            onClick: onViewIngredient,
          },
          {
            destructive: true,
            icon: postCardIcons.delete,
            key: 'delete',
            label: translate('deletePost'),
            onClick: onDelete,
          },
          {
            icon: postCardIcons.remix,
            isVisible: (post: IPost) => post.status === PostStatus.PUBLIC,
            key: 'remix',
            label: translate('createRemix'),
            onClick: onRemix,
          },
          {
            icon: postCardIcons.repurpose,
            isVisible: (post: IPost) => !post.parent,
            key: 'repurpose',
            label: translate('repurposeToAnotherChannel'),
            onClick: onRepurpose,
          },
          {
            icon: postCardIcons.translate,
            isVisible: (post: IPost) => !post.parent,
            key: 'translate',
            label: translate('translatePost'),
            onClick: onTranslate,
          },
          {
            icon: postCardIcons.viewPlatform,
            isVisible: (post: IPost) => Boolean(post.platformUrl),
            key: 'open-platform',
            label: translate('openOnPlatform'),
            onClick: onOpenPlatformUrl,
          },
        ]
      : [
          {
            icon: postCardIcons.viewPlatform,
            isVisible: (post: IPost) => Boolean(post.platformUrl),
            key: 'open-platform',
            label: translate('openOnPlatform'),
            onClick: onOpenPlatformUrl,
          },
        ];

  return { primaryCardAction, secondaryCardActions };
}
