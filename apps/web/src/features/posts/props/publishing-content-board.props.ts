import type { IPost, IReleaseGroup } from '@genfeedai/contracts/interfaces';
import type { PostsService } from '@services/content/posts.service';
import type { ReleaseGroupsService } from '@services/content/release-groups.service';
import type { ReactNode } from 'react';
import type { PublishingContentLibraryItem } from '@/features/posts/library/publishing-content-library.helpers';

/** `cancelled` and `other` are drawn only when they hold a post. */
export type PublishingBoardColumnId =
  | 'attention'
  | 'draft'
  | 'review'
  | 'scheduled'
  | 'published'
  | 'cancelled'
  | 'other';

export interface PublishingContentBoardProps {
  getTitleHref: (item: PublishingContentLibraryItem) => string | undefined;
  hasError: boolean;
  isLoading: boolean;
  /** Set while it is unknown which posts still wait for approval. */
  isMoveDisabled?: boolean;
  items: PublishingContentLibraryItem[];
  /** A board move was saved. A republish answers with a new release's id. */
  onReleaseChanged: (
    releaseId: string,
    updated: IReleaseGroup,
  ) => void | Promise<void>;
  onRetry: () => void | Promise<unknown>;
  postsById: ReadonlyMap<string, IPost>;
  renderActions: (item: PublishingContentLibraryItem) => ReactNode;
  /** Off once the person picked an order of their own. */
  sortBySchedule: boolean;
}

export interface PublishingContentBoardCardProps {
  actions: ReactNode;
  column: PublishingBoardColumnId;
  isDragging: boolean;
  /** Can be dragged and selected; false where the API would refuse it. */
  isMovable: boolean;
  isSelected: boolean;
  item: PublishingContentLibraryItem;
  onDragEnd: () => void;
  onDragStart: (itemId: string) => void;
  onToggleSelected: (itemId: string) => void;
  post?: IPost;
  titleHref?: string;
}

export interface PublishingBoardMovesOptions {
  items: PublishingContentLibraryItem[];
  onReleaseChanged: PublishingContentBoardProps['onReleaseChanged'];
}

export interface PublishingItemActionsOptions {
  getPostsService: () => Promise<PostsService>;
  getReleasesService: () => Promise<ReleaseGroupsService>;
  /** Its posts are deleted: close whatever still shows it. */
  onItemRemoved: (item: PublishingContentLibraryItem) => void;
  /** Opens the post beside the board or list. */
  onOpen: (item: PublishingContentLibraryItem) => void;
  /** One action at a time; every button waits while it is set. */
  pendingAction: string | null;
  postsById: ReadonlyMap<string, IPost>;
  /** Reads a changed post again. */
  reconcileItem: (
    itemId: string,
    isRelease: boolean,
    removedIds?: string[],
  ) => Promise<void>;
  setPendingAction: (action: string | null) => void;
}

/** A campaign's releases on the shared board. */
export interface CampaignContentBoardProps {
  brandId?: string | null;
  campaignId?: string;
  hasError: boolean;
  isLoading: boolean;
  onOpenRelease: (releaseId: string) => void;
  onRefetch: () => Promise<unknown>;
  onReleaseChanged: (updated: IReleaseGroup) => void;
  onReleaseRemoved: (releaseId: string) => void;
  organizationId?: string | null;
  releases: IReleaseGroup[];
  sortBySchedule: boolean;
}
