export const FILE_QUEUE_NAMES = {
  EDITOR_RENDER: 'editor-render',
  FILE_PROCESSING: 'file-processing',
  IMAGE_PROCESSING: 'image-processing',
  VIDEO_PROCESSING: 'video-processing',
  YOUTUBE_PROCESSING: 'youtube-processing',
} as const;

export const FILE_JOB_TYPES = {
  ADD_CAPTIONS: 'add-captions',
  ADD_TEXT_OVERLAY: 'add-text-overlay',
  CLIP_TRIM: 'clip-trim',
  CONVERT_FOR_CHANNEL: 'convert-for-channel',
  CONVERT_TO_PORTRAIT: 'convert-to-portrait',
  DOWNLOAD_FILE: 'download-file',
  EXTRACT_REFERENCE_FRAMES: 'extract-reference-frames',
  HOOK_REMIX: 'hook-remix',
  IMAGE_TO_VIDEO: 'image-to-video',
  KEN_BURNS_EFFECT: 'ken-burns-effect',
  MERGE_VIDEOS: 'merge-videos',
  MIRROR_VIDEO: 'mirror-video',
  PORTRAIT_BLUR: 'portrait-blur',
  RENDER_EDITOR_COMPOSITION: 'render-editor-composition',
  REPOST_VARIANT_VIDEO: 'repost-variant-video',
  RESIZE_VIDEO: 'resize-video',
  REVERSE_VIDEO: 'reverse-video',
  SPLIT_SCREEN: 'split-screen',
  SPLIT_VIDEO: 'split-video',
  TRIM_VIDEO: 'trim-video',
  UPLOAD_YOUTUBE: 'upload-youtube',
  UPLOAD_YOUTUBE_UNLISTED: 'upload-youtube-unlisted',
  VIDEO_TO_AUDIO: 'video-to-audio',
  VIDEO_TO_GIF: 'video-to-gif',
} as const;

export const FILE_JOB_PRIORITY = {
  HIGH: 1,
  LOW: 10,
  NORMAL: 5,
} as const;

export type FileQueueName =
  (typeof FILE_QUEUE_NAMES)[keyof typeof FILE_QUEUE_NAMES];
export type FileJobType = (typeof FILE_JOB_TYPES)[keyof typeof FILE_JOB_TYPES];
export type FileJobPriority =
  (typeof FILE_JOB_PRIORITY)[keyof typeof FILE_JOB_PRIORITY];
