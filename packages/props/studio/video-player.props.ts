import type { RefObject, VideoHTMLAttributes } from 'react';

export interface VideoPlayerConfig {
  controls?: boolean;
  muted?: boolean;
  loop?: boolean;
  playsInline?: boolean;
  autoPlay?: boolean;
  preload?: 'none' | 'metadata' | 'auto';
}

export interface VideoPlayerProps {
  ariaLabel?: string;
  isActive?: boolean;
  mediaClassName?: string;
  mediaProps?: Omit<
    VideoHTMLAttributes<HTMLVideoElement>,
    'children' | 'src' | 'className'
  >;
  videoRef?: RefObject<HTMLVideoElement | null>;
  src?: string;
  /** Optional WebM source preferred over the MP4 fallback. */
  webmSrc?: string;
  thumbnail?: string;
  className?: string;
  onLoad?: () => void;
  onPlaybackError?: (error: unknown) => void;
  config?: VideoPlayerConfig;
}

export interface VideoPlayerControlsProps {
  currentTime: number;
  duration: number;
  isDisabled?: boolean;
  isFullscreen: boolean;
  isMuted: boolean;
  isPlaying: boolean;
  onSeek: (time: number) => void;
  onToggleFullscreen: () => void;
  onToggleMute: () => void;
  onTogglePlay: () => void;
}
