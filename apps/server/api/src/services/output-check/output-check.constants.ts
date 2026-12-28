import type { EditorRenderAssessment } from '@genfeedai/contracts/api-types/contracts/video-qa-report.contract';
import type { OutputCheckMode } from '@genfeedai/contracts/interfaces';

const MICROS_PER_USD = 1_000_000;

/**
 * Scripts are only observed: the check records what it would have done and the
 * customer gets the script as written. `repair` turns on the one rewrite and
 * the stop before media; the recorded results decide when.
 */
export const SCRIPT_CHECK_MODE: OutputCheckMode = 'observe';

/** The most Genfeed pays per UTC day for output checks and repairs together. */
export const OUTPUT_CHECK_DAILY_CAP_MICROS = 25 * MICROS_PER_USD;

/** The most of that one organization can use, so none can use it up for the rest. */
export const OUTPUT_CHECK_ORGANIZATION_DAILY_CAP_MICROS = 2 * MICROS_PER_USD;

/**
 * What one minute of transcription is counted as against the cap. The provider
 * reports no price per call, so this is set well above what one should cost.
 */
export const TRANSCRIPTION_RESERVE_MICROS_PER_MINUTE = 10_000;

/**
 * A finished file that has no billing hold of its own, and so never reaches the
 * generation terminal event, is ready to be checked.
 */
export const MEDIA_READY_EVENT = 'media.ready';

export interface MediaReadyEvent {
  ingredientId: string;
  organizationId: string;
}

/** A video put together from clips or exported from the editor is delivered. */
export const FINISHED_VIDEO_READY_EVENT = 'finished-video.ready';

export interface FinishedVideoReadyEvent extends MediaReadyEvent {
  /** What the export measured on its own file; absent for joined clips. */
  exportAssessment?: EditorRenderAssessment;
  /** Captions were asked for and the video was delivered without them. */
  isCaptionMissing?: boolean;
}
