import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type { ConnectedAccountData } from '@genfeedai/props/ui/display/connected-account.props';

/**
 * First media item of a Posts library row: the Library asset of a post, or the
 * resolved URL a release carries for its media.
 */
export type PublishingContentMedia =
  | { ingredient: IIngredient; isVideo: boolean }
  | { url: string; isVideo: boolean };

export interface PublishingContentThumbnailProps {
  media: PublishingContentMedia | null;
  /** `sm` on a board card; a list row keeps `md`. */
  size?: 'sm' | 'md';
}

/** A row's status badge; its publish or schedule time shows on hover. */
export interface PublishingContentStatusProps {
  /** The provider holds it as a draft: the badge says so instead of the status. */
  isProviderDraft?: boolean;
  /** Its networks no longer have it: the badge says so instead of the status. */
  isRemovedFromPlatform?: boolean;
  /** Genfeed cannot read it: the badge says so instead of the status. */
  needsLiveCheck?: boolean;
  /** Where the provider draft is; left out when its channels differ. */
  platform?: string;
  status: string;
  publishedAt?: string | null;
  scheduledAt?: string | null;
}

/** A non-plain format worth a tag on a row; plain posts carry none. */
export type PublishingContentFormat =
  | 'thread'
  | 'long-post'
  | 'video'
  | 'article'
  | 'newsletter';

/** One target account of a row, rendered as an avatar with a platform badge. */
export interface PublishingContentAccount extends ConnectedAccountData {
  id: string;
}

/** A channel that failed or needs a look, marked on its own icon. */
export interface PublishingContentChannelIssue {
  /** Read with the icon: a dot alone says nothing to a screen reader. */
  label: string;
  tone: 'destructive' | 'warning';
}

export interface PublishingContentChannelsProps {
  /** Target accounts; shown as avatars when known, else platform icons. */
  accounts?: PublishingContentAccount[];
  channels: string[];
  /** By account id when the account is known, else by platform. */
  issues?: ReadonlyMap<string, PublishingContentChannelIssue>;
  /** `sm` on a board card, as plain icons; a list row keeps `md`. */
  size?: 'sm' | 'md';
}

export interface PublishingContentIdentityProps
  extends Omit<PublishingContentChannelsProps, 'issues' | 'size'> {
  /**
   * The row's first media item, shown as a thumbnail. `null` marks a text-only
   * post; leave it out where the list has no media to show.
   */
  media?: PublishingContentMedia | null;
  /** Tag for a non-plain format (thread, long post, video, article, newsletter). */
  format?: PublishingContentFormat;
  summary?: string;
  title: string;
  titleHref?: string;
}

/** When a post went out, or when it goes out, ready to show. */
export interface PublishingContentTime {
  date: Date;
  isPublished: boolean;
  label: string;
}
