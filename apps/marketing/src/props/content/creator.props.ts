import type { PublicViewTarget } from '@data/public-views';
import type { ButtonVariant } from '@genfeedai/contracts';
import type {
  BrandSubscriberPublicSource,
  CreatorProfileTab,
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
  searchParams: Promise<{ page?: string; type?: string }>;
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
  /** The Analytics button shows only when the analytics page can be served. */
  hasAnalytics?: boolean;
  /** "Claim this profile" shows only while the profile waits to be claimed. */
  isClaimable?: boolean;
  profileUrl: string;
  reach?: CreatorReach | null;
}

/** A public profile is claimed by its brand, a private link by its token. */
export type ProfileClaimTarget =
  | { brandId: string; inviteToken?: never }
  | { brandId?: never; inviteToken: string };

export type ClaimProfileButtonProps = ProfileClaimTarget & {
  className?: string;
};

export interface CreatorFrameProps {
  bannerAlt: string;
  bannerUrl?: string | null;
  children: ReactNode;
}

export interface CreatorIdentityProps {
  avatarSrc?: string;
  description?: string | null;
  handle: string;
  label: string;
}

export interface CreatorAccountsProps {
  brand: Brand;
  handle: string;
}

export interface ViewTrackerProps {
  /** The brand id, the article id, or a private link's token. */
  id: string;
  target: PublicViewTarget;
}

export interface CreatorTabsProps {
  active: CreatorProfileView;
  counts: CreatorTabCounts;
  handle: string;
}

export interface CreatorProfileLayoutProps {
  active: CreatorProfileView;
  brand: Brand;
  children: ReactNode;
  counts: CreatorTabCounts;
  handle: string;
  hasAnalytics?: boolean;
  isClaimable?: boolean;
  reach?: CreatorReach | null;
}

export interface CreatorFooterProps {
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

export interface CreatorArticleGridProps {
  articles: Article[];
  handle?: string;
  isBylineVisible?: boolean;
}

/** An article as a card of the same frame as a post card. */
export interface CreatorArticleTileProps {
  article: Article;
  /** The profile the tile sits on; otherwise read from the article's brand. */
  handle?: string;
  /** Shows whose article it is, for listings that mix creators. */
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
   * The post the media belongs to. When set, media is served from the post's
   * permanent addresses (#11617) instead of signed links, which expire while
   * the page that carries them is still cached.
   */
  rendition?: { handle: string; postId: string };
}

export interface CreatorWallTileProps {
  brand: Brand;
  handle: string;
  /** Crops the picture to a fixed height, for a wall that lines tiles up in rows. Off: the picture keeps its media's own frame. */
  isCropped?: boolean;
  /** Leaves out likes, replies and reposts, e.g. where the wall is a showcase. */
  isMetricsHidden?: boolean;
  post: Post;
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

/** The query of a paged community page. */
export interface CommunityPostsRouteProps {
  searchParams: Promise<{ page?: string | string[] }>;
}

/** Which posts a community wall lists by what they carry; omit for all. */
export type CommunityPostMedia = 'any' | 'image' | 'video';

export interface CommunityPostsSectionProps extends CommunityPostsRouteProps {
  active: CommunitySection;
  description: string;
  emptyDescription: string;
  media?: CommunityPostMedia;
  title: string;
}

/** A public post with the creator whose profile it links to. */
export interface CommunityPost {
  brand: Brand;
  handle: string;
  post: Post;
}

export interface CommunityPostsProps {
  posts: CommunityPost[];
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

export interface CreatorGalleryLayoutProps {
  brand: Brand;
  children: ReactNode;
  handle: string;
  /** The breadcrumb's last step. */
  kind: 'analytics' | 'articles' | 'posts';
  subtitle: string;
  title: string;
}
