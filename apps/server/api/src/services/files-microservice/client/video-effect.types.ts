import type { OrbitBlockoutMove } from '@genfeedai/contracts/constants';

export type VideoEffectResult = {
  publicUrl: string;
  s3Key: string;
  duration?: number;
};

export type SplitScreenParams = {
  urls: [string, string];
  layout?: 'horizontal' | 'vertical';
  width?: number;
  height?: number;
  audioFrom?: 'first' | 'none' | 'second';
  outputKey?: string;
};

export type TextOverlayParams = {
  videoUrl: string;
  text: string;
  position?: 'bottom' | 'center' | 'top';
  fontSize?: number;
  fontColor?: string;
  outputKey?: string;
};

export type TrimVideoParams = {
  videoUrl: string;
  startTime: number;
  /** Omit to keep the video to its end. */
  endTime?: number;
  outputKey?: string;
};

export type OrbitBlockoutParams = {
  characters: number;
  durationSeconds: number;
  height: number;
  move: OrbitBlockoutMove;
  outputKey?: string;
  width: number;
};
