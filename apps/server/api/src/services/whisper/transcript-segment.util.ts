export interface TranscriptWord {
  end: number;
  start: number;
  word: string;
}

export interface TranscriptSegment {
  end: number;
  start: number;
  text: string;
  words?: TranscriptWord[];
}

/**
 * The speech model returns its decoding details (tokens, log probabilities,
 * seek offsets) on every segment and word. Workflow contracts refuse unknown
 * fields, so keep only the timed text.
 */
export function toTranscriptSegment(
  segment: TranscriptSegment,
): TranscriptSegment {
  return {
    end: segment.end,
    start: segment.start,
    text: segment.text,
    ...(segment.words
      ? {
          words: segment.words.map(({ end, start, word }) => ({
            end,
            start,
            word,
          })),
        }
      : {}),
  };
}
