/**
 * Files processing interfaces
 * Used by FilesClientService and related file processing services
 */

import type { FileInputType } from '../..';

export type UploadSource =
  | {
      type: FileInputType.FILE;
      path: string;
      discardAfterUpload?: boolean;
    }
  | { type: FileInputType.URL; url: string }
  | { type: FileInputType.BASE64; data: string; contentType: string }
  | { type: FileInputType.BUFFER; data: Buffer; contentType: string };

export interface IApiUploadSource {
  type: FileInputType;
  path?: string;
  /** Delete `path` once it is stored; only the files service can reach it. */
  discardAfterUpload?: boolean;
  url?: string;
  data?: string;
  contentType?: string;
}

export interface ICaptionConfig {
  words: ICaptionWord[];
  style?: ICaptionStyle;
}

export interface ICaptionWord {
  text: string;
  start: number;
  end: number;
}

export interface ICaptionStyle {
  fontFamily?: string;
  fontSize?: number;
  fontColor?: string;
  backgroundColor?: string;
  position?: 'top' | 'center' | 'bottom';
}

export interface IGifOptions {
  fps?: number;
  width?: number;
  startTime?: number;
  duration?: number;
}

export interface IImageToVideoConfig {
  fps?: number;
  duration?: number;
  transition?: string;
  transitionDuration?: number;
}

export interface IImageInput {
  url: string;
  duration?: number;
  order?: number;
}

export interface IKenBurnsOptions {
  zoomStart?: number;
  zoomEnd?: number;
  panX?: number;
  panY?: number;
}

export interface IPortraitBlurOptions {
  blurAmount?: number;
  backgroundColor?: string;
}

export interface ISplitScreenOptions {
  layout?: 'horizontal' | 'vertical' | 'grid';
  gap?: number;
}

export interface ISplitScreenVideo {
  url: string;
  position?: number;
}

export interface IVideoDimensions {
  width: number;
  height: number;
}

export interface IDownloadHeaders {
  [key: string]: string;
}

export interface IFFprobeStream {
  codec_type: 'video' | 'audio' | 'subtitle' | 'data';
  codec_name?: string;
  width?: number;
  height?: number;
  duration?: string;
  bit_rate?: string;
  [key: string]: unknown;
}

export interface IFFprobeFormat {
  bit_rate?: string | number;
  format_name?: string;
  duration?: string | number;
  size?: string | number;
  [key: string]: unknown;
}

/** Raw `ffprobe -show_streams -show_format` payload as the files service returns it. */
export interface IFFprobeResult {
  streams?: IFFprobeStream[];
  format?: IFFprobeFormat;
  [key: string]: unknown;
}

export interface IFileMetadata {
  /** Canonical uploaded identity, validated at the files transport boundary. */
  s3Key?: string;
  /** The type of the stored object, after any re-encoding. */
  contentType?: string;
  width?: number;
  height?: number;
  duration?: number;
  size?: number;
  hasAudio?: boolean;
  /** Audio codec reported by ffprobe; set for audio uploads. */
  audioCodec?: string;
  /** Container (ffprobe format name); set for audio uploads. */
  container?: string;
  publicUrl?: string;
  thumbnailKey?: string;
  thumbnailUrl?: string;
  [key: string]: unknown;
}

export interface IPresignedUploadResult {
  uploadUrl: string;
  publicUrl: string;
  s3Key: string;
}
