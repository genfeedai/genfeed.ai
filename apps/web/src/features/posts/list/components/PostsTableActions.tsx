'use client';

import { PageScope, PostStatus } from '@genfeedai/contracts';
import { ACCOUNT_GENERATION_POST_SOURCE } from '@genfeedai/contracts/constants';
import type { IPost } from '@genfeedai/contracts/interfaces';
import { publishRecovery } from '@helpers/publisher/publish-recovery.helper';
import type { TableAction } from '@props/ui/display/table.props';
import {
  BotMessageSquare,
  CalendarClock,
  Copy,
  ExternalLink,
  Eye,
  Languages,
  Pencil,
  RefreshCw,
  Repeat2,
  Trash2,
} from 'lucide-react';

export type BuildPostsTableActionsParams = {
  scope: PageScope | undefined;
  onDelete: (post: IPost) => void;
  onEdit: (post: IPost) => void;
  onViewIngredient: (post: IPost) => void;
  onOpenPlatformUrl: (post: IPost) => void;
  onRemix: (post: IPost) => void;
  onRepurpose: (post: IPost) => void;
  onTranslate: (post: IPost) => void;
  onRewriteWithAgent?: (post: IPost) => void;
  onRetry: (post: IPost) => void;
  onSuggestScheduleWithAgent?: (post: IPost) => void;
  translate: (key: string) => string;
};

export function buildPostsTableActions({
  scope,
  onDelete,
  onEdit,
  onViewIngredient,
  onOpenPlatformUrl,
  onRemix,
  onRepurpose,
  onTranslate,
  onRewriteWithAgent,
  onRetry,
  onSuggestScheduleWithAgent,
  translate,
}: BuildPostsTableActionsParams): TableAction<IPost>[] {
  if (scope === PageScope.SUPERADMIN) {
    return [
      {
        icon: () => <ExternalLink />,
        isVisible: (post: IPost) => !!post.platformUrl,
        onClick: onOpenPlatformUrl,
        tooltip: translate('view'),
      },
    ];
  }

  return [
    ...(onRewriteWithAgent
      ? [
          {
            icon: () => <BotMessageSquare />,
            isVisible: (post: IPost) => post.status !== PostStatus.PUBLIC,
            onClick: onRewriteWithAgent,
            tooltip: translate('rewriteCaptionWithAgent'),
          } satisfies TableAction<IPost>,
        ]
      : []),
    ...(onSuggestScheduleWithAgent
      ? [
          {
            icon: () => <CalendarClock />,
            isVisible: (post: IPost) => post.status !== PostStatus.PUBLIC,
            onClick: onSuggestScheduleWithAgent,
            tooltip: translate('suggestScheduleWithAgent'),
          } satisfies TableAction<IPost>,
        ]
      : []),
    {
      icon: () => <RefreshCw />,
      isVisible: (post: IPost) =>
        post.status === PostStatus.FAILED &&
        (post.source === ACCOUNT_GENERATION_POST_SOURCE ||
          !publishRecovery(post.targetError)),
      onClick: onRetry,
      tooltip: (post: IPost) =>
        post.source === ACCOUNT_GENERATION_POST_SOURCE
          ? 'Retry generation'
          : 'Retry publishing',
    },
    {
      icon: () => <Eye />,
      isVisible: (post: IPost) => {
        const hasIngredient = post.ingredients && post.ingredients.length > 0;
        return hasIngredient && post.status !== PostStatus.PUBLIC;
      },
      onClick: onViewIngredient,
      tooltip: translate('viewIngredient'),
    },
    {
      icon: () => <Pencil />,
      isVisible: (post: IPost) => {
        const editableStatuses = [
          PostStatus.SCHEDULED,
          PostStatus.DRAFT,
          PostStatus.FAILED,
          PostStatus.PROCESSING,
        ];

        return editableStatuses.includes(post.status as PostStatus);
      },
      onClick: onEdit,
      tooltip: translate('editPost'),
    },
    {
      icon: () => <Trash2 />,
      onClick: (post: IPost) => onDelete(post),
      tooltip: translate('delete'),
      tone: 'destructive',
    },
    {
      icon: () => <Copy />,
      isVisible: (post: IPost) => post.status === PostStatus.PUBLIC,
      onClick: onRemix,
      tooltip: translate('createRemix'),
    },
    {
      icon: () => <Repeat2 />,
      // Threads replies inherit their parent's channel; repurposing them
      // standalone would strand a fragment, so only root posts offer it.
      isVisible: (post: IPost) => !post.parent,
      onClick: onRepurpose,
      tooltip: translate('repurposeToAnotherChannel'),
    },
    {
      icon: () => <Languages />,
      // Translating covers the whole thread, so replies do not offer it.
      isVisible: (post: IPost) => !post.parent,
      onClick: onTranslate,
      tooltip: translate('translatePost'),
    },
    {
      icon: () => <ExternalLink />,
      isVisible: (post: IPost) => !!post.platformUrl,
      onClick: onOpenPlatformUrl,
      tooltip: translate('view'),
    },
  ];
}
