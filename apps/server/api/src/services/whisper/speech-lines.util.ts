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
const MAX_UNSPLIT_WORD_CHARACTERS = 20;
/** WhisperX aligns these character by character, so its units are not words. */
const CHARACTER_ALIGNED_LANGUAGES = new Set(['ja', 'zh']);

/** A spoken unit and where it stands in its segment's text. */
type PlacedWord = SpeechWord & { from: number; to: number };

/** One of WhisperX's own segments, up to 30 seconds of speech. */
function readPassage(value: unknown): TranscriptSegment | undefined {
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

/** Splits on spaces, and by dictionary where a script writes none. */
function splitUnits(text: string): string[] {
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
  return splitSpeechWords(text).flatMap((word) =>
    word.length > MAX_UNSPLIT_WORD_CHARACTERS
      ? Array.from(segmenter.segment(word), ({ segment }) => segment)
      : [word],
  );
}

function placeWords(text: string, words: readonly SpeechWord[]): PlacedWord[] {
  let cursor = 0;
  return words.map((word) => {
    const found = text.indexOf(word.text, cursor);
    const from = found === -1 ? cursor : found;
    cursor = found === -1 ? cursor : found + word.text.length;
    return { ...word, from, to: cursor };
  });
}

function endsLine(line: readonly PlacedWord[], next: PlacedWord): boolean {
  const first = line[0];
  const last = line.at(-1);
  if (!first || !last) return false;
  return (
    SENTENCE_END_PATTERN.test(last.text) ||
    next.startSeconds - last.endSeconds >= MIN_PAUSE_SECONDS ||
    next.endSeconds - first.startSeconds > MAX_LINE_SECONDS ||
    next.to - first.from > MAX_LINE_CHARACTERS
  );
}

/** WhisperX's own segments without their decoding details. */
export function readSpeechPassages(segments: unknown): TranscriptSegment[] {
  return Array.isArray(segments)
    ? segments.flatMap((segment) => readPassage(segment) ?? [])
    : [];
}

/**
 * WhisperX groups up to 30 seconds of speech in one segment, too long for a
 * caption or for choosing where a clip starts. This cuts each segment into
 * short lines at sentence ends and pauses, keeping the text as written.
 *
 * A language WhisperX cannot align has no word times, so its lines share the
 * segment's time by length and carry no `words`.
 */
export function readSpeechLines(
  segments: unknown,
  language: string,
): TranscriptSegment[] {
  if (!Array.isArray(segments)) return [];
  return segments.flatMap((value) => {
    const passage = readPassage(value);
    if (!passage) return [];
    const aligned = readAlignedWords([value], passage.start);
    const hasWordTimes =
      aligned !== undefined && !CHARACTER_ALIGNED_LANGUAGES.has(language);
    const words = placeWords(
      passage.text,
      aligned ??
        spreadWords(splitUnits(passage.text), passage.start, passage.end),
    );

    const lines: PlacedWord[][] = [];
    for (const word of words) {
      const line = lines.at(-1);
      if (!line || endsLine(line, word)) lines.push([word]);
      else line.push(word);
    }
    return lines.map((line, index) => ({
      end: line.at(-1)?.endSeconds ?? passage.end,
      start: line[0]?.startSeconds ?? passage.start,
      // Up to the next line, so text no unit matched is never lost.
      text: passage.text
        .slice(index === 0 ? 0 : line[0]?.from, lines[index + 1]?.[0]?.from)
        .trim(),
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
