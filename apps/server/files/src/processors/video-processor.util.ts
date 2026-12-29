import type { FFmpegService } from '@files/services/ffmpeg/services/ffmpeg.service';
import type { FFmpegProgress } from '@files/shared/interfaces/ffmpeg.interfaces';
import type {
  JobProgress,
  VideoJobData,
} from '@files/shared/interfaces/job.interface';
import { RAW_CUT_JOB_PREFIX } from '@genfeedai/contracts/interfaces';
import type { Job } from 'bullmq';

const YOUTUBE_HOSTS = new Set([
  'm.youtube.com',
  'music.youtube.com',
  'www.youtube.com',
  'youtu.be',
  'youtube.com',
]);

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

export function isYoutubeUrl(value: string | undefined): value is string {
  if (!value) return false;

  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      url.username.length === 0 &&
      url.password.length === 0 &&
      YOUTUBE_HOSTS.has(url.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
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
