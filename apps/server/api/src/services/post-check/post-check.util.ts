import {
  hasSoundTrack,
  isBlankPicture,
  isSilentReport,
  isWholeLength,
} from '@api/services/output-check/file-check.util';
import type { FileLook } from '@api/services/output-check/file-look.util';
import {
  type CredentialPlatform,
  formatPlatformLabel,
  IngredientCategory,
} from '@genfeedai/contracts';
import { getPlatformMediaSpec } from '@genfeedai/contracts/constants/platform-media-specs.constant';
import type { PostCheckFinding } from '@genfeedai/contracts/interfaces';
import type { VideoQaReport } from '@genfeedai/contracts/types';

export type PostMediaKind = 'image' | 'video';

/** Media a channel shows as a picture or a video; anything else is not looked at. */
const MEDIA_KINDS: Partial<Record<string, PostMediaKind>> = {
  [IngredientCategory.AVATAR]: 'video',
  [IngredientCategory.IMAGE]: 'image',
  [IngredientCategory.IMAGE_EDIT]: 'image',
  [IngredientCategory.VIDEO]: 'video',
  [IngredientCategory.VIDEO_EDIT]: 'video',
};

/** Shorter black stretches are usually a fade or a cut. */
const BLACK_MIN_SECONDS = 2;

export function postMediaKind(category: string): PostMediaKind | undefined {
  return MEDIA_KINDS[category];
}

function clock(seconds: number): string {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

function duration(seconds: number): string {
  if (seconds < 60) return `${Math.round(seconds * 10) / 10} seconds`;
  const minutes = Math.round((seconds / 60) * 10) / 10;
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

/** Faults of the file itself, whatever the channel. */
export function findFileFaults(
  kind: PostMediaKind,
  { inspection, report }: FileLook,
): PostCheckFinding[] {
  const noun = kind === 'image' ? 'image' : 'video';
  if (!report.decodeOk || !report.width || !report.height)
    return [
      {
        code: 'does_not_open',
        message: `The ${noun} does not open correctly.`,
      },
    ];
  if (kind === 'image')
    return isBlankPicture(inspection.detectLog)
      ? [{ code: 'blank', message: 'The image is one flat colour.' }]
      : [];

  const findings: PostCheckFinding[] = [];
  if (isWholeLength(report.blackSegments, report.durationSeconds)) {
    findings.push({
      code: 'black',
      message: 'The video is black from start to end.',
    });
  } else {
    const black = report.blackSegments.find(
      ({ end, start }) => end - start >= BLACK_MIN_SECONDS,
    );
    if (black)
      findings.push({
        code: 'black',
        message: `The video is black from ${clock(black.start)} to ${clock(black.end)}.`,
      });
    if (isWholeLength(report.freezeSegments, report.durationSeconds))
      findings.push({
        code: 'frozen',
        message: 'The picture does not move from start to end.',
      });
  }
  if (hasSoundTrack(report) && isSilentReport(report))
    findings.push({
      code: 'silent',
      message: 'The video has a sound track, but nothing can be heard.',
    });
  return findings;
}

/**
 * A shape or length the channel does not take or shows badly. Any shape between
 * the tallest and the widest one the channel lists is fine.
 */
export function findChannelFaults(
  kind: PostMediaKind,
  report: Pick<VideoQaReport, 'durationSeconds' | 'height' | 'width'>,
  channel: { placement?: unknown; platform: string },
): PostCheckFinding[] {
  const spec = getPlatformMediaSpec(
    channel.platform as CredentialPlatform,
    kind,
  );
  if (!spec) return [];
  const label = formatPlatformLabel(channel.platform) ?? channel.platform;
  const findings: PostCheckFinding[] = [];
  const { durationSeconds, height, width } = report;

  // The listed shapes are those of a feed post or a Reel, not of a Story.
  if (height && width && channel.placement !== 'story') {
    const listed = spec.aspectRatios.map((ratio) => ratio.width / ratio.height);
    const range =
      spec.aspectRatioRange ??
      (listed.length > 0
        ? {
            label: spec.aspectRatios.map((ratio) => ratio.label).join(', '),
            max: Math.max(...listed) * (1 + spec.aspectRatioTolerance),
            min: Math.min(...listed) * (1 - spec.aspectRatioTolerance),
          }
        : undefined);
    const shape = width / height;
    if (range && (shape < range.min || shape > range.max))
      findings.push({
        code: 'shape',
        message: `The ${kind} is ${width}x${height}. ${label} shows ${range.label} best.`,
      });
  }

  const { maxDurationSeconds: max, minDurationSeconds: min } = spec;
  if (kind === 'video' && durationSeconds !== null) {
    if (min !== undefined && durationSeconds < min)
      findings.push({
        code: 'length',
        message: `The video lasts ${duration(durationSeconds)}. ${label} needs at least ${duration(min)}.`,
      });
    else if (max !== undefined && durationSeconds > max)
      findings.push({
        code: 'length',
        message: `The video lasts ${duration(durationSeconds)}. ${label} takes ${duration(max)} at most.`,
      });
  }
  return findings;
}

export function bannedWordsFinding(
  phrases: readonly string[],
): PostCheckFinding[] {
  if (phrases.length === 0) return [];
  const listed = phrases.map((phrase) => `"${phrase}"`).join(', ');
  return [
    {
      code: 'banned_words',
      message: `The text uses ${phrases.length === 1 ? 'a word' : 'words'} your brand does not allow: ${listed}.`,
    },
  ];
}

/** Says which file is meant when a post has several. */
export function atPosition(
  findings: readonly PostCheckFinding[],
  position: number,
  total: number,
): PostCheckFinding[] {
  return total < 2
    ? [...findings]
    : findings.map((finding) => ({
        ...finding,
        message: `File ${position} of ${total}: ${finding.message}`,
      }));
}
