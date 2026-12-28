import {
  readAlignedWords,
  splitSpeechWords,
  spreadWords,
} from '@api/services/whisper/speech-words.util';
import type { TranscriptSegment } from '@api/services/whisper/transcript-segment.util';
import type { SpeechWord } from '@genfeedai/contracts/interfaces';

const MAX_LINE_CHARACTERS = 60;
const MAX_LINE_SECONDS = 5;
const MIN_PAUSE_SECONDS = 0.7;
const SENTENCE_END_PATTERN = /[.!?…。！？]["'”’)]*$/u;
const WHITESPACE_PATTERN = /\s/u;

function readSegment(value: unknown): TranscriptSegment | undefined {
  if (value === null || typeof value !== 'object') return undefined;
  const { end, start, text } = value as Record<string, unknown>;
  if (
    typeof start !== 'number' ||
    typeof end !== 'number' ||
    typeof text !== 'string' ||
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end < start ||
    !text.trim()
  )
    return undefined;
  return { end, start, text: text.trim() };
}

function endsLine(
  line: readonly SpeechWord[],
  next: SpeechWord,
  separator: string,
): boolean {
  const first = line[0];
  const last = line.at(-1);
  if (!first || !last) return false;
  const text = [...line, next].map((word) => word.text).join(separator);
  return (
    SENTENCE_END_PATTERN.test(last.text) ||
    next.startSeconds - last.endSeconds >= MIN_PAUSE_SECONDS ||
    next.endSeconds - first.startSeconds > MAX_LINE_SECONDS ||
    text.length > MAX_LINE_CHARACTERS
  );
}

/**
 * WhisperX groups up to 30 seconds of speech in one segment, too long for a
 * caption or for choosing where a clip starts. This cuts each segment into
 * short lines at sentence ends and pauses.
 *
 * A language WhisperX cannot align has no word times, so its lines share the
 * segment's time by length and carry no `words`. Scripts written without
 * spaces come back one character at a time; those are not words either.
 */
export function readSpeechLines(segments: unknown): TranscriptSegment[] {
  if (!Array.isArray(segments)) return [];
  return segments.flatMap((value) => {
    const segment = readSegment(value);
    if (!segment) return [];
    const aligned = readAlignedWords([value], segment.start);
    const words =
      aligned ??
      spreadWords(splitSpeechWords(segment.text), segment.start, segment.end);
    const hasSpaces = WHITESPACE_PATTERN.test(segment.text);
    const separator = hasSpaces ? ' ' : '';
    const hasWordTimes =
      aligned !== undefined && (hasSpaces || words.length === 1);

    const lines: SpeechWord[][] = [];
    for (const word of words) {
      const line = lines.at(-1);
      if (!line || endsLine(line, word, separator)) lines.push([word]);
      else line.push(word);
    }
    return lines.map((line) => ({
      end: line.at(-1)?.endSeconds ?? segment.end,
      start: line[0]?.startSeconds ?? segment.start,
      text: line.map((word) => word.text).join(separator),
      ...(hasWordTimes
        ? {
            words: line.map(({ endSeconds, startSeconds, text }) => ({
              end: endSeconds,
              start: startSeconds,
              word: text,
            })),
          }
        : {}),
    }));
  });
}
