import type {
  McpCardStoryboard,
  McpCardStoryboardFrame,
} from '@mcp/shared/interfaces/mcp-app.interface';
import { record, text } from '@mcp/ui/card-urls';

/** A plan holds 12 shots of 8 cuts each. */
const FRAMES_MAX = 96;
const LABEL_MAX_CHARS = 48;
const SENTENCE_BREAK_PATTERN = /(?<=[.!?])\s/u;
const END_PUNCTUATION_PATTERN = /[.!?]+$/u;

function seconds(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.map(record) : [];
}

function clock(value: number): string {
  return String(Math.round(value * 10) / 10).padStart(2, '0');
}

/** `05–12s`, or `''` when an earlier shot has no length yet. */
function timeRange(start: number | undefined, end: number | undefined): string {
  return start === undefined || end === undefined
    ? ''
    : `${clock(start)}–${clock(end)}s`;
}

/** The first words of a shot's action, to tell frames apart in the grid. */
function shortLabel(value: string): string {
  const sentence = value
    .split(SENTENCE_BREAK_PATTERN)[0]
    ?.replace(END_PUNCTUATION_PATTERN, '');
  if (!sentence) return '';
  if (sentence.length <= LABEL_MAX_CHARS) return sentence;
  const cut = sentence.slice(0, LABEL_MAX_CHARS);
  return `${cut.slice(0, cut.lastIndexOf(' ') || LABEL_MAX_CHARS)}…`;
}

/** The clip a shot's frames are read from: its current final, else its draft. */
function clipId(shot: Record<string, unknown>): string {
  for (const stage of [shot.final, shot.draft]) {
    const render = record(stage);
    if (render.state === 'ready' && render.isCurrent === true) {
      const assetId = text(render.assetId);
      if (assetId) return assetId;
    }
  }
  return '';
}

/**
 * The frame at `offset` into a shot: the still opens the shot, and a finished
 * clip supplies every later moment. Neither means the frame is not made yet.
 */
function frameMedia(
  shot: Record<string, unknown>,
  offset: number,
): McpCardStoryboardFrame['media'] {
  const still =
    shot.stillState === 'fresh' ? text(shot.stillAssetId) : undefined;
  if (still && offset === 0) return { assetId: still, kind: 'image' };
  const clip = clipId(shot);
  return clip ? { assetId: clip, atSeconds: offset, kind: 'video' } : undefined;
}

/**
 * The ordered frames of a shot-by-shot video run, timed from its shot lengths.
 * A clip with timed cuts is one frame per cut.
 */
export function buildCardStoryboard(
  data: Record<string, unknown>,
): McpCardStoryboard | undefined {
  const shots = records(data.shots).sort(
    (a, b) => Number(a.ordinal) - Number(b.ordinal),
  );
  const frames: McpCardStoryboardFrame[] = [];
  let start: number | undefined = 0;
  for (const [index, shot] of shots.entries()) {
    const duration = seconds(shot.durationSeconds);
    const action = text(shot.action);
    const dialogue = text(shot.dialogue);
    const shotId = text(shot.id) || `shot-${index + 1}`;
    const label = text(shot.sectionLabel) || shortLabel(action);
    const cuts = records(shot.cuts);
    const notes = [
      dialogue ? `Dialogue: ${dialogue}` : '',
      text(shot.notes),
    ].filter(Boolean);
    if (cuts.length === 0) {
      const media = frameMedia(shot, 0);
      frames.push({
        direction: [action, ...notes].filter(Boolean),
        id: shotId,
        label: label || `Shot ${index + 1}`,
        ...(media ? { media } : {}),
        time: timeRange(
          start,
          start === undefined || duration === undefined
            ? undefined
            : start + duration,
        ),
      });
    }
    for (const [cutIndex, cut] of cuts.entries()) {
      const from = seconds(cut.startSeconds) ?? 0;
      const to = seconds(cut.endSeconds);
      const framing = text(cut.framing);
      const camera = text(cut.camera);
      const media = frameMedia(shot, from);
      const cutLabel = shortLabel(framing) || label || `Shot ${index + 1}`;
      frames.push({
        direction: [
          // A short framing already heads the frame as its label.
          framing === cutLabel ? '' : framing,
          camera ? `Camera: ${camera}` : '',
          action,
          ...notes,
        ].filter(Boolean),
        id: `${shotId}-${cutIndex + 1}`,
        label: cutLabel,
        ...(media ? { media } : {}),
        time: timeRange(
          start === undefined ? undefined : start + from,
          start === undefined || to === undefined ? undefined : start + to,
        ),
      });
    }
    start =
      start === undefined || duration === undefined
        ? undefined
        : start + duration;
  }
  if (frames.length === 0) return undefined;
  return {
    frames: frames.slice(0, FRAMES_MAX),
    isPortrait: data.format === '9:16',
    ...(start === undefined
      ? {}
      : { totalSeconds: Math.round(start * 10) / 10 }),
  };
}

/** The storyboard card as the view reads it from untrusted result JSON. */
export function readCardStoryboard(
  value: unknown,
): McpCardStoryboard | undefined {
  const row = record(value);
  const frames = records(row.frames)
    .slice(0, FRAMES_MAX)
    .flatMap((frame): McpCardStoryboardFrame[] => {
      const id = text(frame.id);
      const media = record(frame.media);
      const assetId = text(media.assetId);
      if (!id) return [];
      return [
        {
          direction: Array.isArray(frame.direction)
            ? frame.direction.map(text).filter(Boolean).slice(0, 8)
            : [],
          id,
          label: text(frame.label),
          ...(assetId && (media.kind === 'image' || media.kind === 'video')
            ? {
                media: {
                  assetId,
                  atSeconds: seconds(media.atSeconds),
                  kind: media.kind,
                },
              }
            : {}),
          time: text(frame.time),
        },
      ];
    });
  return frames.length
    ? {
        frames,
        isPortrait: row.isPortrait === true,
        totalSeconds: seconds(row.totalSeconds),
      }
    : undefined;
}

/** The storyboard in words, for clients that show no card. */
export function storyboardLines({
  frames,
  totalSeconds,
}: McpCardStoryboard): string[] {
  return [
    `Storyboard: ${frames.length} ${frames.length === 1 ? 'frame' : 'frames'}${totalSeconds ? `, ${totalSeconds}s` : ''}`,
    ...frames.map((frame, index) =>
      [
        `${index + 1}. ${[frame.time, frame.label].filter(Boolean).join(' · ')}${frame.media ? '' : ' (no frame yet)'}`,
        ...frame.direction.map((line) => `   ${line.replaceAll('\n', ' ')}`),
      ].join('\n'),
    ),
  ];
}
