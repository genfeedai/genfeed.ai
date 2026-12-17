import {
  packSpeechWordTimings,
  readSpeechWordTimings,
  SPEECH_WORD_TIMINGS_KEY,
  type SpeechWordTiming,
} from '@api/services/integrations/elevenlabs/elevenlabs-word-timings.util';
import { splitSpeechWords } from '@api/services/whisper/speech-words.util';
import type { SpeechWord } from '@genfeedai/contracts/interfaces';

/** Where an avatar video keeps the words it says in `providerData`. */
const SPEECH_TEXT_KEY = 'speechText';

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

/** `providerData` with the speech added and everything else kept. */
export function withAvatarSpeech(
  providerData: unknown,
  text: string,
  timings?: readonly SpeechWordTiming[],
): Record<string, unknown> {
  return {
    ...record(providerData),
    [SPEECH_TEXT_KEY]: text,
    ...(timings
      ? { [SPEECH_WORD_TIMINGS_KEY]: packSpeechWordTimings(timings) }
      : {}),
  };
}

/** The stored script, and its timed words when every word has a time. */
export function readAvatarSpeech(providerData: unknown): {
  text?: string;
  words?: SpeechWord[];
} {
  const data = record(providerData);
  const text = data[SPEECH_TEXT_KEY];
  if (typeof text !== 'string' || !text.trim()) return {};
  const words = splitSpeechWords(text);
  const timings = readSpeechWordTimings(data[SPEECH_WORD_TIMINGS_KEY]);
  if (timings?.length !== words.length) return { text };
  return {
    text,
    words: timings.map((timing, index) => ({
      ...timing,
      text: words[index] ?? '',
    })),
  };
}
