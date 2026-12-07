import type { PublicViewTarget } from '@data/public-views';
import type { ButtonVariant } from '@genfeedai/contracts';
import type {
  BrandSubscriberPublicSource,
  CreatorProfileTab,
  PublicMediaSort,
} from '@genfeedai/contracts/constants';
import type {
  IImage,
  IPublicBrandReach,
  IVideo,
} from '@genfeedai/contracts/interfaces';
import type { ICreatorTipTarget } from '@genfeedai/contracts/interfaces/billing';
import type { CreatorPostMediaItem } from '@genfeedai/helpers/content/public-post.helper';
import type { Article } from '@models/content/article.model';
import type { Post } from '@models/content/post.model';
import type { Brand } from '@models/organization/brand.model';
import type { ReactNode } from 'react';

export interface CopyLinkButtonProps {
  /** Layout only (width, alignment); the button owns its look. */
  className?: string;
  url: string;
}

/** `null` is the "All" view; a tab narrows the grid to one kind. */
export type CreatorProfileView = CreatorProfileTab | null;

export interface CreatorRouteParams {
  handle: string;
}

export interface CreatorRouteProps {
  params: Promise<CreatorRouteParams>;
}

export interface CreatorProfileRouteProps extends CreatorRouteProps {
  searchParams: Promise<{ page?: string; platform?: string; type?: string }>;
}

export interface CreatorPostRouteProps {
  params: Promise<CreatorRouteParams & { id: string }>;
}

export interface CreatorTabCounts {
  articles: number;
  images: number;
  posts: number;
  videos: number;
}

/** Lifetime totals across every connected platform; see the contract. */
export type CreatorReach = IPublicBrandReach;

export interface CreatorReachProps {
  reach: CreatorReach | null;
}

export interface CreatorHeaderProps {
  brand: Brand;
  handle: string;
  profileUrl: string;
  reach?: CreatorReach | null;
}

export interface CreatorAccountsProps {
  brand: Brand;
  handle: string;
}

export interface ViewTrackerProps {
  /** The brand id for a profile, the article id for an article. */
  id: string;
  target: PublicViewTarget;
}

export interface CreatorTabsProps {
  active: CreatorProfileView;
  counts: CreatorTabCounts;
  /** The chosen kind's filter, shown right-aligned on the tabs' row. */
  filter?: ReactNode;
  handle: string;
}

export interface CreatorProfileLayoutProps {
  active: CreatorProfileView;
  brand: Brand;
  children: ReactNode;
  counts: CreatorTabCounts;
  /** The chosen kind's filter, shown right-aligned on the tabs' row. */
  filter?: ReactNode;
  handle: string;
  reach?: CreatorReach | null;
}

export interface CreatorFooterProps {
  /** The creator's handle, without the `@`. */
  handle: string;
  referralCode?: string | null;
}

export interface CreatorSectionProps {
  children: ReactNode;
  /** Where "View more" goes; omitted when the section shows everything. */
  href?: string;
  title: string;
  /** Hides the section when 0; the count itself is shown in the tab label. */
  total: number;
}

export interface CreatorArticleCardProps {
  article: Article;
  /** The profile the card sits on; otherwise read from the article's brand. */
  handle?: string;
  /** Shows whose article it is, for listings that mix creators. */
  isBylineVisible?: boolean;
}

export interface CreatorArticleGridProps {
  articles: Article[];
  handle?: string;
  isBylineVisible?: boolean;
}

export interface CreatorPostCardProps {
  handle: string;
  post: Post;
}

export interface CreatorPostMetricsProps {
  post: Post;
}

export interface CreatorPostMetricProps {
  icon: ReactNode;
  /** The label for one, read by screen readers: "like", "comment". */
  singular: string;
  value: number;
}

export interface CreatorPostCoverProps {
  images: CreatorPostMediaItem[];
}

export interface CreatorPostMediaProps {
  /** Alternative text for every item: the post's title. */
  alt: string;
  media: CreatorPostMediaItem[];
  /**
   * The post the media belongs to. When set, pictures are served from the
   * post's permanent resized addresses (#11617) instead of the signed original.
   */
  rendition?: { handle: string; postId: string };
}

/** One tile of the wall: a post or an article, with the date it went out. */
export type CreatorFeedItem =
  | { article: Article; at: string; kind: 'article' }
  | { at: string; kind: 'post'; post: Post };

export interface CreatorFeedProps {
  /** The creator's picture, worn by text-only tiles as the account's avatar. */
  brand: Brand;
  handle: string;
  items: CreatorFeedItem[];
  /** Narrower tiles let a phone fit two columns, as posts do. */
  minColumnWidth?: number;
}

export interface CreatorArticleTileProps {
  article: Article;
  handle: string;
}

export interface CreatorWallTileProps {
  brand: Brand;
  handle: string;
  post: Post;
}

export interface CreatorWallFilterProps {
  /** The platform the wall is narrowed to, or null for every post. */
  active: string | null;
  handle: string;
  /** Platforms the creator has connected, one chip each. */
  platforms: string[];
}

export interface ProfileSubscribeProps {
  /** The creator's handle, without the `@`. */
  handle: string;
  source: Extract<BrandSubscriberPublicSource, 'profile' | 'article' | 'post'>;
  sourceRef?: string;
  /**
   * `bar` is the joined Newsletter + Subscribe group that spans a rail.
   * `compact` is one button that sits in a row of actions.
   */
  layout?: 'bar' | 'compact';
  /** The button's look; a row with a primary action asks for `secondary`. */
  variant?: ButtonVariant;
  /** Layout only (width, shape) for the compact button. */
  className?: string;
}

export interface CommunityCreatorCardProps {
  brand: Brand;
}

export interface MakeYourOwnBannerProps {
  /** The creator whose page the reader is on, for tracking. */
  handle: string;
  /**
   * `inline` is the end-of-article band; `rail` is the same offer stacked into
   * the outline column, so it can sit beside the body while it is read.
   */
  layout?: 'inline' | 'rail';
  /** The creator's referral code, carried into sign-up. */
  referralCode?: string | null;
}

/** Who the Support modal can send credits to, while it checks the visitor. */
export type SupportModalState =
  | { status: 'loading' }
  | { status: 'signed-out' }
  | { status: 'missing' }
  | { status: 'ready'; target: ICreatorTipTarget };

export interface SupportCreatorModalProps {
  /** The article the reader is on, when sent from an article page. */
  articleId?: string;
  handle: string;
  /** The creator's logo, shown beside their name in the modal. */
  logoUrl?: string;
  onOpenChange: (isOpen: boolean) => void;
}

export interface SupportCreatorButtonProps {
  /** The button's wording; defaults to `Support @handle`. */
  label?: string;
  /** The article the reader is on, when sent from an article page. */
  articleId?: string;
  /** Layout only (width, alignment); the button owns its look. */
  className?: string;
  handle: string;
  /** The creator's logo, shown beside their name in the modal. */
  logoUrl?: string;
}

/** A section of the community gallery, one per sub-nav link. */
export type CommunitySection =
  | 'articles'
  | 'creators'
  | 'discover'
  | 'images'
  | 'posts'
  | 'videos';

export interface CommunityNavProps {
  active: CommunitySection;
}

export interface CommunitySectionLayoutProps {
  active: CommunitySection;
  /** Controls for the listing, such as its order, beside the heading. */
  actions?: ReactNode;
  children: ReactNode;
  description: string;
  title: string;
}

export interface CommunitySortMenuProps {
  active: PublicMediaSort;
  /** The gallery page the order applies to, e.g. `/community/videos`. */
  basePath: string;
}

/** The query of a community gallery page. */
export interface CommunityGalleryRouteProps {
  searchParams: Promise<{ sort?: string | string[] }>;
}

export interface CommunityCreatorsRouteProps {
  searchParams: Promise<{ page?: string | string[] }>;
}

/** The image or video an operator featured at the top of /community. */
export interface CommunityFeaturedMedia {
  /** The creator's handle; featured media shows only from public profiles. */
  handle: string;
  kind: 'image' | 'video';
  media: IImage | IVideo;
}

export interface CommunityFeaturedHeroProps {
  featured: CommunityFeaturedMedia;
  /** Catalog labels of the models, by model key. */
  modelCredits?: Record<string, string>;
}

export interface ClaimHandleBandProps {
  /** Heading id, so the page can link to the band. */
  id?: string;
}

/** One post or article on a creator's posts page, as plain data for the client feed. */
export interface CreatorContentItem {
  category: string;
  coverUrl?: string;
  href: string;
  id: string;
  kind: 'article' | 'post';
  minutes: number;
  publishedAt: string;
  summary?: string;
  title: string;
}

export interface CreatorContentFeedProps {
  items: CreatorContentItem[];
}
