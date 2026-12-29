import { Platform } from '@genfeedai/contracts';

/** Platforms whose creators the outlier library tracks. */
export const OUTLIER_LIBRARY_PLATFORMS = [
  Platform.YOUTUBE,
  Platform.INSTAGRAM,
  Platform.TIKTOK,
  Platform.TWITTER,
] as const;

export type OutlierLibraryPlatform = (typeof OUTLIER_LIBRARY_PLATFORMS)[number];

/**
 * Platforms whose posts the library lists, to the app and to agents. YouTube
 * is tracked and read but joins the list once its platform policy step is
 * done (#11639).
 */
export const OUTLIER_LIBRARY_LISTED_PLATFORMS = [
  Platform.INSTAGRAM,
  Platform.TIKTOK,
  Platform.TWITTER,
] as const satisfies readonly OutlierLibraryPlatform[];

export type OutlierLibraryListedPlatform =
  (typeof OUTLIER_LIBRARY_LISTED_PLATFORMS)[number];

/** `removed` is a creator's removal request: never listed, never read again. */
export const OUTLIER_CREATOR_STATUSES = [
  'active',
  'unreadable',
  'removed',
] as const;

export type OutlierCreatorStatus = (typeof OUTLIER_CREATOR_STATUSES)[number];

export type OutlierLibraryTier = 'outlier' | 'breakout';

/**
 * The one fixed list of niches (#12356). A creator, a brand's own niche, a UGC
 * format's topic (#12306) and the niche pages (#11662) all use these keys; the
 * label of each is a translation, never stored. Add a niche here, with its
 * hashtag rules in `@genfeedai/helpers`, and nowhere else.
 */
export const OUTLIER_NICHES = [
  'ai',
  'beauty',
  'business',
  'education',
  'entertainment',
  'fashion',
  'finance',
  'fitness',
  'food',
  'gaming',
  'health',
  'home',
  'lifestyle',
  'parenting',
  'pets',
  'travel',
] as const;

export type OutlierNiche = (typeof OUTLIER_NICHES)[number];

/** Account size bands by followers; `max` is exclusive, `null` is open. */
export const OUTLIER_ACCOUNT_SIZE_RANGES = {
  macro: { max: null, min: 1_000_000 },
  mid: { max: 1_000_000, min: 100_000 },
  micro: { max: 100_000, min: 10_000 },
  nano: { max: 10_000, min: 0 },
} as const satisfies Record<string, { max: number | null; min: number }>;

export const OUTLIER_ACCOUNT_SIZES = ['nano', 'micro', 'mid', 'macro'] as const;

export type OutlierAccountSize = (typeof OUTLIER_ACCOUNT_SIZES)[number];

/**
 * Who posts from an account: a person, or a company, shop or product. No
 * platform says so reliably, so the answer comes from the hand list or from
 * the one model call a creator gets (#12356).
 */
export const OUTLIER_POSTED_BY = ['creator', 'brand'] as const;

export type OutlierPostedBy = (typeof OUTLIER_POSTED_BY)[number];

/** What a source calls a post: a TikTok or X video, an Instagram reel, an Instagram or X post. */
export const OUTLIER_POST_TYPES = ['video', 'reel', 'post'] as const;

export type OutlierPostType = (typeof OUTLIER_POST_TYPES)[number];

/** A creator to track, from a trend refresh, a niche scan or a niche seed list. */
export interface OutlierLibraryCreatorInput {
  platform: OutlierLibraryPlatform;
  externalId: string;
  handle: string;
  displayName?: string | null;
  followersCount?: number | null;
  nicheTags?: readonly string[];
  postedBy?: OutlierPostedBy;
}

/** One post read from a creator, before its multiple is known. */
export interface OutlierLibraryPostInput {
  externalId: string;
  url: string;
  publishedAt: Date;
  /** `null` when the platform returned no views for this post. */
  views: number | null;
  likes?: number | null;
  comments?: number | null;
  shares?: number | null;
  saves?: number | null;
  /** The platform's own link to the post's cover picture, never a video. */
  coverUrl?: string | null;
  isPinned?: boolean | null;
  /** `null` is unknown, as Instagram Business Discovery returns it. */
  isPromoted?: boolean | null;
  soundId?: string | null;
  hashtags?: readonly string[];
  caption?: string | null;
  format?: string | null;
  /** The creator's followers when the read returned them. */
  authorFollowersCount?: number | null;
  /** The creator's profile picture link when the read returned it. */
  authorAvatarUrl?: string | null;
  /** The platform's link to the video file, used once in memory, never stored. */
  videoUrl?: string | null;
}

export interface OutlierLibraryReadResult {
  creatorId: string;
  status: 'ready' | 'insufficient_data' | 'zero_baseline';
  medianViews: number | null;
  sampleSize: number;
  /** Posts listed after this read. */
  listedCount: number;
}

export interface OutlierLibraryListQuery {
  /** A platform that is not listed matches nothing. */
  platform?: OutlierLibraryPlatform;
  /** Matches a creator's handle or a post's caption, ignoring case. */
  search?: string;
  tier?: OutlierLibraryTier;
  /** A post matches when its creator has any of these niches. */
  niche?: readonly OutlierNiche[];
  /** A post matches when it is any of these types. */
  type?: readonly OutlierPostType[];
  /** Only posts whose video was watched and given one of these formats. */
  videoFormat?: readonly OutlierVideoFormat[];
  /** A post matches when its creator is in any of these bands. */
  accountSize?: readonly OutlierAccountSize[];
  /** Unknown accounts match neither. */
  postedBy?: OutlierPostedBy;
  limit?: number;
  offset?: number;
}

export type CaptionOpeningType =
  | 'pov'
  | 'question'
  | 'list'
  | 'number'
  | 'command'
  | 'versus';

export const CAPTION_OPENING_MIN_CREATORS = 3;

export interface CaptionOpeningGroup {
  type: CaptionOpeningType;
  formula: string;
  creatorCount: number;
  medianMultiple: number;
  oldestCountsReadAt: string;
  newestCountsReadAt: string;
  examples: Array<{
    id: string;
    creator: string;
    caption: string;
    countsReadAt: string;
    multiple: number;
    url: string;
  }>;
}

export interface NicheCaptionOpenings {
  niche: OutlierNiche;
  groups: CaptionOpeningGroup[];
}

/** The one closed list of video formats a watched video can be given. */
export const OUTLIER_VIDEO_FORMATS = [
  'talking_head',
  'tutorial',
  'list',
  'demo',
  'before_after',
  'skit',
  'interview',
  'reaction',
  'day_in_life',
  'voiceover_footage',
  'text_on_screen',
  'other',
] as const;

export type OutlierVideoFormat = (typeof OUTLIER_VIDEO_FORMATS)[number];

/** What the model saw in a video, apart from what it guesses about it. */
export interface OutlierVideoBreakdown {
  analysedAt: string;
  format: OutlierVideoFormat | null;
  /** The model's guess, never shown as a fact. */
  guess: { whyItWorks: string } | null;
  seen: {
    opening: string;
    pacing: string;
    structure: Array<{
      endSeconds: number;
      startSeconds: number;
      what: string;
    }>;
  } | null;
  status: 'analysed' | 'not_analysed';
}

export const OUTLIER_FORMAT_MIN_CREATORS = 3;

export interface OutlierFormatGroup {
  creatorCount: number;
  examples: CaptionOpeningGroup['examples'];
  format: Exclude<OutlierVideoFormat, 'other'>;
  medianMultiple: number;
}

export interface OutlierFormats {
  analysedCount: number;
  groups: OutlierFormatGroup[];
}

/** A listed post with its creator, as a list read returns it. */
export interface OutlierLibraryPostRecord {
  matchedNiche: OutlierNiche | null;
  nicheMatch: 'post' | 'creator' | null;
  id: string;
  platform: OutlierLibraryPlatform;
  externalId: string;
  url: string;
  publishedAt: Date;
  views: number;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  saves: number | null;
  /** The platform's own cover link. It can expire between weekly reads. */
  coverUrl: string | null;
  countsReadAt: Date;
  medianViews: number;
  sampleSize: number;
  outlierRatio: number;
  outlierTier: OutlierLibraryTier;
  soundId: string | null;
  hashtags: string[];
  captionExcerpt: string | null;
  format: string | null;
  /** Null while the video has not been watched. */
  breakdown: OutlierVideoBreakdown | null;
  creator: {
    id: string;
    handle: string;
    displayName: string | null;
    avatarUrl: string | null;
    followersCount: number | null;
    /** The creator's niche, or empty while none could be told. */
    nicheTags: string[];
    /** Creator or brand, or null while it is not known. */
    postedBy: OutlierPostedBy | null;
  };
}

/** A listed post as the list route returns it: dates are ISO strings. */
export interface OutlierLibraryPostResponse
  extends Omit<OutlierLibraryPostRecord, 'countsReadAt' | 'publishedAt'> {
  countsReadAt: string;
  publishedAt: string;
}

export interface OutlierLibraryListParams {
  limit?: number;
  page?: number;
  platform?: OutlierLibraryPlatform;
  search?: string;
  tier?: OutlierLibraryTier;
  niche?: readonly OutlierNiche[];
  type?: readonly OutlierPostType[];
  videoFormat?: readonly OutlierVideoFormat[];
  accountSize?: readonly OutlierAccountSize[];
  postedBy?: OutlierPostedBy;
}

/** Most creators one baseline lookup may name. */
export const OUTLIER_BASELINE_LOOKUP_MAX_HANDLES = 50;

/**
 * A creator's typical post, as the extension reads it to score the posts it
 * sees (#11888). Only creators with a ready baseline are returned.
 */
export interface OutlierCreatorBaseline {
  platform: OutlierLibraryListedPlatform;
  handle: string;
  displayName: string | null;
  /** Median views of the creator's latest matured posts. */
  medianViews: number;
  sampleSize: number;
  /** ISO time of the read the median comes from. */
  readAt: string;
}
