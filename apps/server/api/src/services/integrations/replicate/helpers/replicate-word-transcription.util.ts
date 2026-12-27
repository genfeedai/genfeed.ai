import { toAudioDataUri } from '@api/services/integrations/replicate/helpers/audio-data-uri.util';
import { readAlignedWords } from '@api/services/whisper/speech-words.util';
import type { SpeechWord } from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';
import type Replicate from 'replicate';

const WHISPERX_VERSION =
  '655845d6190ef70573c669245f245892cd039df4b880a1e3a65852c09252f5cc';

/**
 * Every spoken word with its start and end. The Whisper version that
 * `transcribeAudio` pins returns segments only, so this one uses WhisperX.
 */
export const transcribeWithWordTimes = traced(
  'transcribeWithWordTimes',
  async (
    client: Replicate,
    audio: { data: Buffer; filename: string },
    observe: <T>(operation: Promise<T>) => Promise<T>,
  ): Promise<SpeechWord[]> => {
    const prediction = await observe(
      client.predictions.create({
        input: { align_output: true, audio_file: toAudioDataUri(audio) },
        version: WHISPERX_VERSION,
      }),
    );
    const result = await client.wait(prediction);
    if (result.status !== 'succeeded') {
      throw new Error(
        `Word transcription did not finish (status ${result.status})`,
      );
    }
    const output = result.output as {
      detected_language?: unknown;
      segments?: unknown;
    } | null;
    const words = readAlignedWords(output?.segments);
    if (!words) {
      throw new Error(
        `Word transcription returned no word times (language ${String(output?.detected_language ?? 'unknown')})`,
      );
    }
    return words;
  },
);
