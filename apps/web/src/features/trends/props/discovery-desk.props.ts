import type { BrandRemixSourceSelector } from '@genfeedai/contracts/api-types/contracts/brand-remix-run.contract';
import type {
  AdsResearchItem,
  ISourcePost,
  ITrendVideo,
} from '@genfeedai/contracts/interfaces';

import type { TrendContentItem } from '@props/trends/trends-page.props';
import type { ReactNode } from 'react';

type DiscoveryDeskItemKind = 'trend' | 'source_post' | 'viral_video' | 'ad';

/**
 * `trends` = public platform trend surface, `following` = creators the brand
 * follows via Social Sources, `imported` = a single post saved by URL or the
 * extension for remix, `ads` = saved competitor ads from public archives.
 * Imported is not brand Knowledge. The brand's own posts are never signals;
 * they live in Analytics and Library.
 */
export type DiscoveryDeskSource = 'trends' | 'following' | 'imported' | 'ads';

/** Organic posts vs paid competitor ads in the mixed For you feed. */
export type DiscoveryDeskOriginFilter = 'all' | 'organic' | 'paid';

export type DiscoveryDeskSort =
  | 'velocity'
  | 'virality'
  | 'recency'
  | 'engagement'
  | 'days_running';

export interface DiscoveryDeskItemMetrics {
  comments?: number;
  likes?: number;
  shares?: number;
  views?: number;
}

export interface DiscoveryDeskItem {
  /** Stable across the table/light-table views: `${kind}:${id}`. */
  key: string;
  kind: DiscoveryDeskItemKind;
  id: string;
  platform: string;
  source: DiscoveryDeskSource;
  authorHandle?: string;
  /** Display name of the author, for the avatar's initials and tooltip. */
  authorName?: string;
  /** The author's profile picture, when the source collected one. */
  authorAvatarUrl?: string;
  title?: string;
  text?: string;
  thumbnailUrl?: string;
  mediaUrl?: string;
  /** Every image of a multi-image post, in order. Unset for a single one. */
  mediaUrls?: string[];
  /** A saved copy of a TikTok or Instagram clip, once a paid user has played it. */
  playbackUrl?: string;
  sourceUrl?: string;
  contentType: 'image' | 'post' | 'tweet' | 'video';
  publishedAt?: string;
  observedAt?: string;
  /** Whole days an ad ran from start date to the day it was read (#12361). */
  daysRunning?: number;
  /** Number of creative versions reported by the archive, when disclosed. */
  versionCount?: number;
  /** Meets the proven ad bar (days running or version count threshold). */
  isProven?: boolean;
  metrics: DiscoveryDeskItemMetrics;
  /** Sum of the available metrics. */
  engagement: number;
  /** Engagement per hour since publishedAt. 0 when publishedAt is unknown. */
  velocity: number;
  /** trendViralityScore for trend items, 0 for source posts and viral videos. */
  virality: number;
  trendTopic?: string;
  matchedTrends: string[];
  /** null when remix is unavailable for this item. */
  remixSelector: BrandRemixSourceSelector | null;
  raw:
    | { kind: 'trend'; item: TrendContentItem }
    | { kind: 'source_post'; post: ISourcePost }
    | { kind: 'viral_video'; video: ITrendVideo }
    | { kind: 'ad'; ad: AdsResearchItem };
}

export interface DeskLightTableViewProps {
  cursorKey: string | null;
  href: (path: string) => string;
  items: DiscoveryDeskItem[];
  onCursor: (key: string) => void;
  onSelectAd?: (ad: AdsResearchItem) => void;
  onSelectFinding?: (item: DiscoveryDeskItem) => void;
  onToggleSaveAd?: (items: AdsResearchItem[]) => void;
  onToggleSelect: (key: string) => void;
  savedMutating?: boolean;
  selection: Set<string>;
}

export interface DeskLightCardProps {
  isPreviewActive: boolean;
  /** Any card on the desk is selected, so every checkbox stays visible. */
  isSelectionActive: boolean;
  onPreviewChange: (key: string | null) => void;
  isCursored: boolean;
  isSelected: boolean;
  item: DiscoveryDeskItem;
  onCursor: (key: string) => void;
  onOpenVideo: (item: DiscoveryDeskItem) => void;
  onSelectAd?: (ad: AdsResearchItem) => void;
  onSelectFinding?: (item: DiscoveryDeskItem) => void;
  onToggleSaveAd?: (items: AdsResearchItem[]) => void;
  onToggleSelect: (key: string) => void;
  savedMutating?: boolean;
}

export interface DeskCarouselSlidesProps {
  /** The first slide: the tile's own preview. */
  children: ReactNode;
  urls: string[];
}

export interface DeskSelectionBarProps {
  items: DiscoveryDeskItem[];
  onClear: () => void;
}

export interface UseDeskKeyboardOptions {
  cursorKey: string | null;
  onClearSelection: () => void;
  onMoveCursor: (direction: 1 | -1) => void;
  onRemix: (item: DiscoveryDeskItem) => void;
  onToggleSelect: (key: string) => void;
  selectedItem: DiscoveryDeskItem | null;
}

export interface DeskMediaPreviewProps {
  item: DiscoveryDeskItem;
  isActive: boolean;
  /** Keep the signal's own shape (masonry tiles) instead of a 16:9 frame. */
  isNativeAspect?: boolean;
  className?: string;
  /** Extra classes on the poster image, e.g. the shared masonry hover motion. */
  mediaClassName?: string;
  onThumbnailError?: () => void;
}
