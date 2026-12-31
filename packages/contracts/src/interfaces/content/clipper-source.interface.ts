export const CLIPPER_SOURCE_SCHEMA_VERSION = 1 as const;

/** `youtube` only reads projects made before link sources were removed. */
export const CLIPPER_SOURCE_KINDS = ['youtube', 'upload', 'library'] as const;

export type ClipperSourceKind = (typeof CLIPPER_SOURCE_KINDS)[number];

/**
 * Unsubmitted new-project form state kept on a `draft` clip project.
 * An upload draft keeps only the filename; the file itself is re-picked.
 */
export interface ClipperProjectDraft {
  filename?: string;
  updatedAt: string;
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

/** What every caller reads when it asks Genfeed to fetch a YouTube link. */
export const YOUTUBE_DOWNLOAD_REFUSAL =
  "Genfeed can't download from YouTube. Upload the video file instead.";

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
