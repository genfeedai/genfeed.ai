export interface StatItemProps {
  end: number;
  suffix: string;
  label: string;
  index: number;
}

export interface DemoCardProps {
  title: string;
  description: string;
  thumbnailUrl?: string;
  videoUrl?: string;
  platform?: string;
}

export interface OutputFormat {
  description: string;
  title: string;
}

export interface HowStep {
  description: string;
  title: string;
}

export interface HeroVideoProps {
  alt: string;
  mp4Src: string;
  posterSrc: string;
  webmSrc: string;
}

/**
 * One card in the homepage output rail.
 *
 * The still is required and the clip is not. A card whose clip has not been
 * generated yet is a normal state, not a broken one — it renders as the still
 * it already had, and starts moving the day its clip is published.
 */
export interface HomeOutputAsset {
  alt: string;
  /** The English name of the format, which identifies the card in every language. */
  format: string;
  /** The name shown on the card, in the page's language; the format when absent. */
  label?: string;
  mp4?: string;
  poster: string;
  title: string;
  webm?: string;
}

/** One tile of the wall of trending videos in the trend-to-ad scene. */
export interface HomeTrendTile {
  id: string;
  /** 0 to 2 when the scene turns this trend into the ad of that position. */
  pick?: 0 | 1 | 2;
  platform: 'instagram' | 'tiktok' | 'youtube';
  src: string;
  /** Views as the app writes them, such as "2.4M". */
  views: string;
}

/**
 * One screen of the app on the homepage: a screenshot of the real app UI
 * rendered with demo data (a fictional brand), not a drawn layout. The file is
 * 2x of `width` by `height`.
 */
export interface HomeAppScreen {
  alt: string;
  caption: string;
  height: number;
  src: string;
  width: number;
}

export interface HomeOutputCardProps {
  asset: HomeOutputAsset;
  /** The rail preloads only the first card; the rest wait until they scroll in. */
  isPreloaded: boolean;
}

/**
 * One "say this, get that" pair.
 *
 * The homepage sells what the agent can be asked for, not the formats it
 * supports: a capability list invites a feature comparison, a request the
 * reader recognises does not. `href` sends them to the page for that job.
 */
export interface AgentPrompt {
  /** What the reader would type, in their words. */
  ask: string;
  /** What comes back, concrete enough to picture. */
  result: string;
  /** The audience page that continues this promise. */
  href: string;
  /** Short label for the destination link. */
  hrefLabel: string;
}

/** One media piece on the homepage output board: what it is, where it goes. */
export interface HomeBoardMediaProps {
  asset: HomeOutputAsset;
  className?: string;
  destination: string;
  detail?: string;
  isPlayable?: boolean;
  label: string;
}

/** One written piece on the homepage output board, drawn as the thing itself. */
export interface HomeBoardTextProps {
  children: React.ReactNode;
  className?: string;
  destination: string;
  label: string;
}

/** One row in the "Review" mock: a draft and the state it is in. */
export interface HomeReviewRow {
  label: string;
  state: string;
  variant: 'outline' | 'success' | 'info';
}
