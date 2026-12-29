import type { SpeechWord } from '@genfeedai/contracts/interfaces';

const WORD_PATTERN = /\S+/gu;
const NON_WORD_PATTERN = /[^\p{L}\p{N}]+/gu;
/** Below this share of matching words, the script is not what the video says. */
const MIN_SCRIPT_MATCH = 0.6;

type PartlyTimedWord = {
  endSeconds?: number;
  startSeconds?: number;
  text: string;
};

function round(seconds: number): number {
  return Math.round(seconds * 1_000) / 1_000;
}

function finite(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : undefined;
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

/** The words a caption shows: runs of non-space characters. */
export function splitSpeechWords(text: string): string[] {
  return text.match(WORD_PATTERN) ?? [];
}

/** Shares a stretch of speech between words, longer words taking longer. */
export function spreadWords(
  words: readonly string[],
  startSeconds: number,
  endSeconds: number,
): SpeechWord[] {
  const letters = words.reduce((total, word) => total + word.length, 0);
  const duration = Math.max(0, endSeconds - startSeconds);
  let spoken = 0;
  return words.map((text) => {
    const start = startSeconds + (duration * spoken) / letters;
    spoken += text.length;
    return {
      endSeconds: round(startSeconds + (duration * spoken) / letters),
      startSeconds: round(start),
      text,
    };
  });
}

/**
 * Reads WhisperX segments into timed words. WhisperX leaves the times off a
 * word it cannot align, such as a number; those share the gap between their
 * timed neighbours. Returns nothing when no word is timed, which is what it
 * sends for a language it has no alignment model for.
 */
export function readAlignedWords(
  segments: unknown,
  speechStart = 0,
): SpeechWord[] | undefined {
  if (!Array.isArray(segments)) return undefined;
  const words: PartlyTimedWord[] = [];
  let speechEnd = 0;
  for (const segment of segments) {
    const { end, words: segmentWords } = record(segment);
    speechEnd = Math.max(speechEnd, finite(end) ?? 0);
    if (!Array.isArray(segmentWords)) continue;
    for (const item of segmentWords) {
      const word = record(item);
      const text =
        typeof word.word === 'string' ? word.word.replace(/\s+/gu, '') : '';
      if (!text) continue;
      const startSeconds = finite(word.start);
      const endSeconds = finite(word.end);
      const isTimed =
        startSeconds !== undefined &&
        endSeconds !== undefined &&
        endSeconds >= startSeconds;
      words.push(isTimed ? { endSeconds, startSeconds, text } : { text });
    }
  }
  if (!words.some((word) => word.startSeconds !== undefined)) return undefined;

  const timed: SpeechWord[] = [];
  let untimed: string[] = [];
  for (const { endSeconds, startSeconds, text } of words) {
    if (startSeconds === undefined || endSeconds === undefined) {
      untimed.push(text);
      continue;
    }
    timed.push(
      ...spreadWords(
        untimed,
        timed.at(-1)?.endSeconds ?? speechStart,
        startSeconds,
      ),
      {
        endSeconds: round(endSeconds),
        startSeconds: round(startSeconds),
        text,
      },
    );
    untimed = [];
  }
  return [
    ...timed,
    ...spreadWords(untimed, timed.at(-1)?.endSeconds ?? speechStart, speechEnd),
  ];
}

/** Longest run of words both lists say in the same order, as index pairs. */
function matchWords(
  script: readonly string[],
  heard: readonly string[],
): [number, number][] {
  const width = heard.length + 1;
  const lengths = new Uint32Array((script.length + 1) * width);
  const at = (row: number, column: number) =>
    lengths[row * width + column] ?? 0;
  const isSame = (row: number, column: number) =>
    script[row] !== '' && script[row] === heard[column];
  for (let row = script.length - 1; row >= 0; row -= 1) {
    for (let column = heard.length - 1; column >= 0; column -= 1) {
      lengths[row * width + column] = isSame(row, column)
        ? at(row + 1, column + 1) + 1
        : Math.max(at(row + 1, column), at(row, column + 1));
    }
  }
  const pairs: [number, number][] = [];
  let row = 0;
  let column = 0;
  while (row < script.length && column < heard.length) {
    if (isSame(row, column)) {
      pairs.push([row, column]);
      row += 1;
      column += 1;
    } else if (at(row + 1, column) >= at(row, column + 1)) row += 1;
    else column += 1;
  }
  return pairs;
}

/**
 * Puts a script's own spelling on the times of the words heard in the video.
 * A script word the transcript spells differently takes its time from the
 * words heard between its matched neighbours. When too little matches, the
 * script is not what was said and the heard words are returned as they are.
 */
export function alignScriptWords(
  scriptText: string,
  heard: readonly SpeechWord[],
): SpeechWord[] {
  const script = splitSpeechWords(scriptText);
  const normalize = (word: string) =>
    word.normalize('NFKC').toLowerCase().replace(NON_WORD_PATTERN, '');
  const pairs = matchWords(
    script.map(normalize),
    heard.map((word) => normalize(word.text)),
  );
  if (
    pairs.length === 0 ||
    pairs.length < Math.max(script.length, heard.length) * MIN_SCRIPT_MATCH
  )
    return [...heard];

  const words: SpeechWord[] = [];
  let nextHeard = 0;
  const fillUntil = (scriptIndex: number, heardIndex: number) => {
    const gapWords = script.slice(words.length, scriptIndex);
    const heardInGap = heard.slice(nextHeard, heardIndex);
    words.push(
      ...spreadWords(
        gapWords,
        heardInGap[0]?.startSeconds ?? words.at(-1)?.endSeconds ?? 0,
        heardInGap.at(-1)?.endSeconds ??
          heard[heardIndex]?.startSeconds ??
          words.at(-1)?.endSeconds ??
          0,
      ),
    );
  };
  for (const [scriptIndex, heardIndex] of pairs) {
    fillUntil(scriptIndex, heardIndex);
    const match = heard[heardIndex];
    const text = script[scriptIndex];
    if (!match || text === undefined) continue;
    words.push({ ...match, text });
    nextHeard = heardIndex + 1;
  }
  fillUntil(script.length, heard.length);
  return words;
}
