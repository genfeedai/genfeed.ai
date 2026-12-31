import type { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import type { FFmpegProgress } from '@files/shared/interfaces/ffmpeg.interfaces';
import type {
  JobProgress,
  VideoJobData,
} from '@files/shared/interfaces/job.interface';
import { RAW_CUT_JOB_PREFIX } from '@genfeedai/contracts/interfaces';
import type { Job } from 'bullmq';

export interface VideoCompletionResult {
  duration?: number;
  endTime?: number;
  ingredientId?: string;
  jobId?: string;
  jobType?: string;
  outputPath?: string;
  s3Key?: string;
  startTime?: number;
  url?: string;
}

/** The sentence a person reads when a source is over a tool's length limit. */
export function sourceTooLongMessage(maxDurationSeconds: number): string {
  const minutes = Math.floor(maxDurationSeconds / 60);
  return `This video is longer than ${minutes} minutes. Pick a shorter one.`;
}

export function toJobProgress(ffmpegProgress: FFmpegProgress): JobProgress {
  return {
    fps: ffmpegProgress.fps,
    frames: ffmpegProgress.frames,
    percent: ffmpegProgress.percent || 50,
    size: ffmpegProgress.size,
    speed: ffmpegProgress.speed,
    time: ffmpegProgress.time,
  };
}

/**
 * Drops what a finished render no longer needs. A caller that reads the stored
 * copy by key gets nothing local; any other gets the output, which stays on
 * disk until the API has uploaded it.
 */
export async function releaseRenderFiles(
  ffmpeg: Pick<FFmpegService, 'cleanupTempFiles' | 'removeTempDir'>,
  render: {
    ingredientId: string;
    inputs: string[];
    isPersistedOutputOnly?: boolean;
    name: string;
    outputPath: string;
  },
): Promise<{ outputPath?: string }> {
  if (render.isPersistedOutputOnly) {
    await ffmpeg.removeTempDir(render.name, render.ingredientId);
    return {};
  }
  await ffmpeg.cleanupTempFiles(...render.inputs);
  return { outputPath: render.outputPath };
}

export function isFinalAttempt(
  job: Pick<Job, 'attemptsMade' | 'opts'>,
): boolean {
  return job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
}

export function isRawCutJob(job: Job<VideoJobData>): boolean {
  return String(job.id).startsWith(RAW_CUT_JOB_PREFIX);
}
