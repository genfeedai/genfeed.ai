export const CLIPPER_SOURCE_SCHEMA_VERSION = 1 as const;

export const CLIPPER_SOURCE_KINDS = ['youtube', 'upload', 'library'] as const;

export type ClipperSourceKind = (typeof CLIPPER_SOURCE_KINDS)[number];

/** Source kinds a creator picks in the new-project form; Library sources start from their asset. */
export const CLIPPER_DRAFT_SOURCE_KINDS = ['youtube', 'upload'] as const;

export type ClipperDraftSourceKind =
  (typeof CLIPPER_DRAFT_SOURCE_KINDS)[number];

/**
 * Unsubmitted new-project form state kept on a `draft` clip project.
 * An upload draft keeps only the filename; the file itself is re-picked.
 */
export interface ClipperProjectDraft {
  filename?: string;
  sourceKind: ClipperDraftSourceKind;
  updatedAt: string;
  youtubeUrl?: string;
}

export const CLIPPER_SOURCE_STATUSES = [
  'validating',
  'uploading',
  'queued',
  'downloading',
  'extracting',
  'ready-for-transcription',
  'completed',
  'failed',
] as const;

export type ClipperSourceStatus = (typeof CLIPPER_SOURCE_STATUSES)[number];

export const CLIPPER_PROCESSING_FLOWS = ['quick', 'review'] as const;

export type ClipProcessingFlow = (typeof CLIPPER_PROCESSING_FLOWS)[number];

/**
 * YouTube downloads that a retry cannot fix. The files service throws the
 * message and logs what yt-dlp said, so its raw text never reaches a person.
 */
export const YOUTUBE_SOURCE_FAILURES = [
  {
    code: 'clip_source_youtube_refused',
    message:
      'YouTube refused to let us download this video. Upload the video file instead.',
  },
  {
    code: 'clip_source_youtube_private',
    message: 'This YouTube video is private. Upload the video file instead.',
  },
  {
    code: 'clip_source_youtube_unavailable',
    message:
      'This YouTube video is not available. Upload the video file instead.',
  },
] as const;

export type YoutubeSourceFailureCode =
  (typeof YOUTUBE_SOURCE_FAILURES)[number]['code'];

export const CLIPPER_SOURCE_DOWNLOAD_FAILED_CODE =
  'clip_source_youtube_download_failed';
export const CLIPPER_SOURCE_TOO_LONG_CODE = 'clip_source_too_long';

/** Clips are chosen from what is said, so a silent source has none to offer. */
export const CLIPPER_SOURCE_NO_SPEECH_FAILURE = {
  code: 'clip_source_no_speech',
  message: 'We found no speech in this video. Use one where someone talks.',
} as const;

export interface ClipperSourceFailure {
  code: string;
  message: string;
  retryable: boolean;
}

/** Durable media produced or confirmed by ingestion. Never contains a presigned URL. */
export interface ClipperSourceArtifact {
  contentType: string;
  durationSeconds?: number;
  mediaUrl: string;
  storageKey?: string;
}

/**
 * Durable, storage-provider-neutral source state for a Studio clip project.
 * Credentials and presigned URLs must never be persisted in this contract.
 */
export interface ClipperSourceContract {
  schemaVersion: typeof CLIPPER_SOURCE_SCHEMA_VERSION;
  kind: ClipperSourceKind;
  status: ClipperSourceStatus;
  fingerprint: string;
  flow: ClipProcessingFlow;
  retryCount: number;
  maxRetries: number;
  updatedAt: string;
  artifact?: ClipperSourceArtifact;
  contentType?: string;
  durationSeconds?: number;
  failure?: ClipperSourceFailure | null;
  filename?: string;
  ingredientId?: string;
  jobId?: string;
  sizeBytes?: number;
  /** Read live into responses once the stored file has expired; never stored. */
  storageExpiredAt?: string;
  /** Read live into responses while the Library record is deleted; never stored. */
  isDeletedFromLibrary?: boolean;
}
