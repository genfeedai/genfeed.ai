import { toAudioDataUri } from '@api/services/integrations/replicate/helpers/audio-data-uri.util';
import { readSpeechLines } from '@api/services/whisper/speech-lines.util';
import { readAlignedWords } from '@api/services/whisper/speech-words.util';
import type { TranscriptSegment } from '@api/services/whisper/transcript-segment.util';
import type { SpeechWord } from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';
import type Replicate from 'replicate';

const WHISPERX_VERSION =
  '655845d6190ef70573c669245f245892cd039df4b880a1e3a65852c09252f5cc';

type Observe = <T>(operation: Promise<T>) => Promise<T>;

interface WhisperXInput {
  /** A public URL or a data URI. */
  audio: string;
  language?: string;
  prompt?: string;
}

/** Community models require a pinned version; the model endpoint is official-only. */
async function runWhisperX(
  client: Replicate,
  { audio, language, prompt }: WhisperXInput,
  observe: Observe,
): Promise<{ id: string; language: string; segments: unknown }> {
  const prediction = await observe(
    client.predictions.create({
      input: {
        align_output: true,
        audio_file: audio,
        ...(language ? { language } : {}),
        ...(prompt ? { initial_prompt: prompt } : {}),
      },
      version: WHISPERX_VERSION,
    }),
  );
  const result = await client.wait(prediction);
  if (result.status !== 'succeeded') {
    throw new Error(`Transcription did not finish (status ${result.status})`);
  }
  const output = result.output as {
    detected_language?: unknown;
    segments?: unknown;
  } | null;
  return {
    id: result.id,
    language:
      typeof output?.detected_language === 'string'
        ? output.detected_language
        : 'unknown',
    segments: output?.segments,
  };
}

/** Every spoken word with its start and end. */
export const transcribeWithWordTimes = traced(
  'transcribeWithWordTimes',
  async (
    client: Replicate,
    audio: { data: Buffer; filename: string },
    observe: Observe,
  ): Promise<SpeechWord[]> => {
    const { language, segments } = await runWhisperX(
      client,
      { audio: toAudioDataUri(audio) },
      observe,
    );
    const words = readAlignedWords(segments);
    if (!words) {
      throw new Error(
        `Word transcription returned no word times (language ${language})`,
      );
    }
    return words;
  },
);

/** What is said, in short timed lines. */
export const transcribeSpeechLines = traced(
  'transcribeSpeechLines',
  async (
    client: Replicate,
    input: WhisperXInput,
    observe: Observe,
  ): Promise<{
    id: string;
    language: string;
    lines: TranscriptSegment[];
  }> => {
    const { id, language, segments } = await runWhisperX(
      client,
      input,
      observe,
    );
    return { id, language, lines: readSpeechLines(segments) };
  },
);
