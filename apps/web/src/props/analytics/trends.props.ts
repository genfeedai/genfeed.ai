import type { Timeframe } from '@genfeedai/contracts';
import type {
  ITrendHashtag,
  ITrendSound,
  ITrendVideo,
} from '@genfeedai/contracts/interfaces';

interface ViralVideoLeaderboardProps {
  videos: ITrendVideo[];
  isLoading?: boolean;
  timeframe?: Timeframe.H24 | Timeframe.H72 | Timeframe.D7;
  onTimeframeChange?: (
    timeframe: Timeframe.H24 | Timeframe.H72 | Timeframe.D7,
  ) => void;
  onVideoClick?: (video: ITrendVideo) => void;
  className?: string;
}

export interface TrendingHashtagsProps {
  hashtags: ITrendHashtag[];
  isLoading?: boolean;
  selectedPlatform?: string;
  onHashtagClick?: (hashtag: ITrendHashtag) => void;
  className?: string;
}

export interface TrendingSoundsProps {
  sounds: ITrendSound[];
  isLoading?: boolean;
  onSoundClick?: (sound: ITrendSound) => void;
  onPlaySound?: (sound: ITrendSound) => void;
  className?: string;
}

export interface SocialMediaPlayerProps {
  contentType: string;
  mediaUrl?: string | null;
  sourceUrl?: string | null;
  thumbnailUrl?: string | null;
  title?: string;
  className?: string;
  /** Shows the platform's icon when the thumbnail is missing or fails to load. */
  platform?: string;
  /** The trend video's id; lets the player ask for a saved TikTok or Instagram copy. */
  trendVideoId?: string | null;
  /** A Discovery feed tile's source reference id; the same ask when it has no trend video id. */
  trendReferenceId?: string | null;
  /** A followed creator post's id; the same ask for a Discovery feed tile of that kind. */
  sourcePostId?: string | null;
  /** A saved copy the trend data already carries, played without asking again. */
  playbackUrl?: string | null;
  /** Frame a vertical video (TikTok, Reels) instead of a 16:9 one. */
  isPortrait?: boolean;
  /** Play a TikTok or Instagram video in the platform's own player; nothing is saved. */
  usePlatformPlayer?: boolean;
}

export interface TrendVideoGalleryProps extends ViralVideoLeaderboardProps {
  selectedHashtag?: string;
  onClearHashtag?: () => void;
}
