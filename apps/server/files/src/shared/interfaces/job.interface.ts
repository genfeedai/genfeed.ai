import type {
  BeatSyncCutStrategy,
  VideoEaseCurve,
  VideoTransition,
} from '@genfeedai/contracts';
import type {
  ClipperReferenceFrameSet,
  ICaptionBurnStyle,
  IChannelVideoTarget,
  IEditorRenderCorrelation,
  IEditorRenderJobParams,
} from '@genfeedai/contracts/interfaces';
import type {
  FileJobPriority as JobPriority,
  FileJobType as JobType,
} from '@genfeedai/contracts/queue';

interface BaseJobData {
  id: string;
  type: JobType;
  ingredientId: string;
  userId: string;
  organizationId: string;
  room?: string; // WebSocket room (e.g., 'user:${userId}')
  priority?: JobPriority;
  metadata: {
    websocketUrl: string;
    s3Bucket?: string;
    retryAttempts?: number;
  };
  createdAt: Date;
}

export interface VideoJobData extends BaseJobData {
  params: VideoProcessingParams;
}

export interface ImageJobData extends BaseJobData {
  params: ImageProcessingParams;
}

export interface FileJobData extends BaseJobData {
  params: FileProcessingParams;
  url?: string;
  filePath?: string;
  delay?: number;
}

export interface TaskProcessingConfig {
  s3Key?: string;
  captionContent?: string;
  captionLanguage?: string;
  orientation?: 'portrait' | 'landscape' | 'square';
  aspectRatio?: string;
  resolution?: string;
  width?: number;
  height?: number;
  duration?: number;
  count?: number;
}

export interface YoutubeCredential {
  clientId: string;
  clientSecret: string;
  accessToken: string;
  refreshToken: string;
  redirectUri: string;
}

export interface YoutubeJobData extends BaseJobData {
  /** Canonical key authorized by the API producer, never a browser input. */
  sourceStorageKey?: string;
  postId: string;
  credential: YoutubeCredential;
  brandId?: string;
  title: string;
  description: string;
  tags?: string[];
  /** The "altered or synthetic content" disclosure, sent as `status.containsSyntheticMedia`. */
  containsSyntheticMedia?: boolean;
  /** The audience declaration, sent as `status.selfDeclaredMadeForKids`. */
  selfDeclaredMadeForKids?: boolean;
  isUnlisted: boolean;
  status?: 'public' | 'private' | 'scheduled' | 'unlisted';
  scheduledDate?: string;
  /** Set on the job right after YouTube accepts the video, so a retry skips the upload. */
  externalId?: string;
}

export interface VideoProcessingParams {
  // Common params
  inputPath?: string;
  outputPath?: string;
  s3Key?: string;
  /**
   * video-to-audio: also store a remote non-YouTube source (for example a
   * provider-hosted Library video) and return its key, so later steps read
   * it from storage. YouTube sources are always stored.
   */
  materializeSource?: boolean;
  /**
   * video-to-audio: refuse a YouTube source longer than this. Checked before
   * the download when YouTube reports the length, and again once it is on disk.
   */
  maxDurationSeconds?: number;
  assetManifest?: IEditorRenderJobParams['assetManifest'];
  rendererVersion?: IEditorRenderJobParams['rendererVersion'];
  editorSourceStorageKeys?: IEditorRenderJobParams['sourceStorageKeys'];
  snapshot?: IEditorRenderJobParams['snapshot'];
  editorRender?: IEditorRenderCorrelation;

  // Channel conversion params
  channelVideoTarget?: IChannelVideoTarget;

  // Resize params
  width?: number;
  height?: number;
  format?: 'portrait' | 'landscape' | 'square';
  framingMode?: 'center-crop' | 'contain-blur';

  // Merge params
  sourceIds?: string[];
  sourceStorageKeys?: string[];
  normalizeClips?: boolean;
  isPersistedOutputOnly?: boolean;
  isCaptionsEnabled?: boolean;
  isResizeEnabled?: boolean;
  transition?: VideoTransition;
  transitionDuration?: number;
  /** Silent cuts with a deceleration and short endpoint hold. */
  easeToHold?: boolean;
  zoomEaseCurve?: VideoEaseCurve;
  zoomConfigs?: Array<{
    startZoom?: number;
    endZoom?: number;
    startX?: number;
    startY?: number;
    endX?: number;
    endY?: number;
  }>;
  music?: string; // Music ingredient ID
  musicStorageKey?: string; // Canonical object key resolved by the scoped API producer
  musicVolume?: number; // 0-1 (converted from 0-100)
  isMuteVideoAudio?: boolean;
  endCardStorageKey?: string; // Brand end card image appended after the merge
  endCardDuration?: number; // Seconds the end card stays on screen
  endCardBackgroundColor?: string; // #RRGGBB behind a card that does not fill the frame
  lutStorageKey?: string; // Brand .cube colour LUT applied to the merged video, before the end card
  isBeatSyncEnabled?: boolean; // Trim clips so every cut lands on a beat of the music
  beatSyncCutStrategy?: BeatSyncCutStrategy;
  /** Two-pass EBU R128 loudness normalization (default -14 LUFS / -1.5 dBTP) (#9995). */
  isLoudnormEnabled?: boolean;
  loudnessTargetLufs?: number;
  loudnessTruePeakDbtp?: number;
  loudnessLra?: number;
  isVoiceChainEnabled?: boolean;

  // Caption params
  captionContent?: string;
  captionLanguage?: string;
  /** Draws the captions into the picture; without it they are a soft track. */
  captionStyle?: ICaptionBurnStyle;

  // Text overlay params
  text?: string;
  position?: 'top' | 'bottom' | 'center';
  /** Font key or label for the overlay text; unknown values use the default. */
  fontFamily?: string;

  // Audio conversion params
  audioCodec?: string;
  audioBitrate?: string;
  audioFormat?: string;

  // Repost variant params
  isMirrored?: boolean;
  speed?: number;
  zoom?: number;
  trimStartSeconds?: number;

  // Trim params
  startTime?: number;
  endTime?: number;

  // General params
  duration?: number;
  fps?: number;
  quality?: number;

  // Frame extraction params
  outputDir?: string;
  frameCount?: number;
  timestamps?: number[];

  // Video metadata params
  videoPath?: string;
}

export interface ImageProcessingParams {
  inputPath?: string;
  outputPath?: string;
  s3Key?: string;

  // Image to video params
  images?: string[];
  duration?: number;
  fps?: number;
  slideText?: Array<{
    duration: number;
    voiceText: string;
    overlayText?: string;
  }>;
  fontFamily?: string;
  dimensions?: { width: number; height: number };
  isWatermarkEnabled?: boolean;

  // Ken Burns params
  zoomLevel?: number;
  panDirection?: 'left' | 'right' | 'up' | 'down';
  isClipSelected?: boolean;

  // Split screen params
  layout?: 'horizontal' | 'vertical' | 'grid';
  videos?: string[];

  // Portrait blur params
  inputType?: string;
  videoFile?: string;

  // Resize params
  width?: number;
  height?: number;
  quality?: number;
}

export interface FileFrame {
  image?: string;
  voice?: string;
  imageToVideo?: string;
  duration: number;
  overlayText?: string;
  voiceText: string;
}

export interface FileProcessingParams {
  /** Canonical key authorized by the API producer, signed at execution. */
  sourceStorageKey?: string;
  // Download params
  url?: string;
  type?: string;
  index?: number;

  // Prepare files params
  frames?: FileFrame[];
  musicId?: string;

  // Cleanup params
  isDeleteOutputEnabled?: boolean;
  tempDirs?: string[];

  // S3 upload params
  filePath?: string;
  s3Key?: string;
  contentType?: string;

  // Watermark params
  watermarkText?: string;
  dimensions?: { width: number; height: number };

  // Clips params
  clipDuration?: number;
  clipCount?: number;

  // Captions overlay params
  captions?: Array<{
    duration: number;
    voiceText: string;
    overlayText?: string;
  }>;
}

export interface JobProgress {
  percent: number;
  frames?: number;
  fps?: number;
  time?: string;
  speed?: string;
  size?: string;
  // Step-based progress for merge operations
  step?:
    | 'downloading'
    | 'downloading-music'
    | 'merging'
    | 'resizing'
    | 'color-grading'
    | 'adding-end-card'
    | 'uploading';
  stepProgress?: number; // 0-100 progress within current step
  currentStepLabel?: string; // Human-readable label like "Downloading videos (2/3)"
  totalSteps?: number;
}

export interface JobResult {
  success: boolean;
  referenceFrames?: ClipperReferenceFrameSet;
  jobId?: string;
  jobType?: string;
  outputPath?: string;
  s3Key?: string;
  url?: string;
  sourceS3Key?: string;
  sourceDurationSeconds?: number;
  sourceUrl?: string;
  duration?: number;
  width?: number;
  height?: number;
  size?: number;
  error?: string;
  frameCount?: number;
  metadata?: unknown;
  /** Merge: whether the clips were trimmed onto the music's beats. */
  isBeatSynced?: boolean;
}
