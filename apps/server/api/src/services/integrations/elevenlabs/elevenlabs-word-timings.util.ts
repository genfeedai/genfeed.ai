/** Where an ingredient keeps its `[start, end]` word timings in `providerData`. */
export const SPEECH_WORD_TIMINGS_KEY = 'speechWordTimings';

/** When one spoken word starts and ends, in seconds from the start of the audio. */
export interface SpeechWordTiming {
  endSeconds: number;
  startSeconds: number;
}

/** ElevenLabs' per-character alignment of the audio it just generated. */
export interface ElevenLabsCharacterAlignment {
  characterEndTimesSeconds?: number[];
  characterStartTimesSeconds?: number[];
  characters?: string[];
}

const WHITESPACE_PATTERN = /^\s$/u;

function round(seconds: number): number {
  return Math.round(seconds * 1_000) / 1_000;
}

/**
 * Word timings from ElevenLabs' character alignment: a word runs from the
 * start of its first character to the end of its last, and whitespace
 * separates words. Returns nothing when the alignment is missing or its
 * arrays do not line up, so a caller falls back to estimated timing instead
 * of trusting a broken one.
 */
export function speechWordTimings(
  alignment: ElevenLabsCharacterAlignment | null | undefined,
): SpeechWordTiming[] | undefined {
  const characters = alignment?.characters;
  const starts = alignment?.characterStartTimesSeconds;
  const ends = alignment?.characterEndTimesSeconds;
  if (!characters?.length || !starts || !ends) return undefined;
  if (starts.length !== characters.length || ends.length !== characters.length)
    return undefined;
  const words: SpeechWordTiming[] = [];
  let current: SpeechWordTiming | undefined;
  for (const [index, character] of characters.entries()) {
    const start = starts[index];
    const end = ends[index];
    if (
      start === undefined ||
      end === undefined ||
      !Number.isFinite(start) ||
      !Number.isFinite(end)
    )
      return undefined;
    if (WHITESPACE_PATTERN.test(character)) {
      current = undefined;
      continue;
    }
    if (current) current.endSeconds = round(end);
    else {
      current = { startSeconds: round(start), endSeconds: round(end) };
      words.push(current);
    }
  }
  return words.length > 0 ? words : undefined;
}

/** Reads word timings stored on an ingredient, dropping anything malformed. */
export function readSpeechWordTimings(
  value: unknown,
): SpeechWordTiming[] | undefined {
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const words: SpeechWordTiming[] = [];
  for (const item of value) {
    if (!Array.isArray(item) || item.length !== 2) return undefined;
    const [start, end] = item as unknown[];
    if (
      typeof start !== 'number' ||
      typeof end !== 'number' ||
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      end < start
    )
      return undefined;
    words.push({ startSeconds: start, endSeconds: end });
  }
  return words;
}

/** The compact form stored on an ingredient: `[start, end]` pairs in seconds. */
export function packSpeechWordTimings(
  words: readonly SpeechWordTiming[],
): [number, number][] {
  return words.map((word) => [word.startSeconds, word.endSeconds]);
}
