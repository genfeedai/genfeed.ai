import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { FalService } from '@api/services/integrations/fal/services/fal.service';
import { downloadBounded } from '@libs/security/bounded-download';
import { traced } from '@libs/tracing/traced';
import ffmpegPath from 'ffmpeg-static';
import { z } from 'zod';

const execute = promisify(execFile);
// The package binary may be disabled during dependency installation.
// Use the system encoder if the packaged one cannot actually start.
let encoder: Promise<string | null> | undefined;
export function storyEncoder() {
  encoder ??= (async () => {
    for (const candidate of [ffmpegPath, 'ffmpeg']) {
      if (!candidate) continue;
      try {
        await execute(candidate, ['-version'], { timeout: 5000 });
        return candidate;
      } catch {
        /* The optional package may have skipped its binary install. */
      }
    }
    return null;
  })();
  return encoder;
}
const songSchema = z.object({
  lyrics: z.string().trim().min(1).max(4000),
  durationSeconds: z.literal(30),
  model: z.literal('fal-ai/elevenlabs/music'),
});
export const generateSong = traced(
  'generateSong',
  async (fal: FalService, input: Record<string, unknown>, apiKey?: string) => {
    const { lyrics, durationSeconds, model } = songSchema.parse(input);
    const response = await fal.run(
      model,
      {
        prompt: lyrics,
        music_length_ms: durationSeconds * 1000,
        force_instrumental: false,
      },
      apiKey,
    );
    const { url } = z
      .object({ url: z.string().url() })
      .parse(
        response.audio ?? response.audio_file ?? response.output ?? response,
      );
    const { data } = await downloadBounded(url, {
      destination: { allowedSchemes: ['https:'] },
      deadlineMs: 90000,
      maxBytes: 15 * 1024 * 1024,
      createError: () => new Error('Song download failed'),
      timeoutError: new Error('Song download expired'),
    });
    return data;
  },
);

/**
 * Mix only local, previously authorized audio. A pair of quiet bells marks the opening.
 * An attribution-licensed score's credit is written into the MP3's comment and copyright tags.
 */
export const radioMix = traced(
  'radioMix',
  async (voice: Buffer, music: Buffer, seconds = 600, credit?: string) => {
    if (!Number.isInteger(seconds) || seconds < 5 || seconds > 600)
      throw new Error('Invalid radio play length');
    const binary = await storyEncoder();
    if (!binary) throw new Error('Story audio requires FFmpeg');
    const dir = await mkdtemp(join(tmpdir(), 'story-'));
    try {
      await Promise.all([
        writeFile(join(dir, 'voice'), voice),
        writeFile(join(dir, 'music'), music),
      ]);
      const args = [
        '-nostdin',
        '-v',
        'error',
        '-protocol_whitelist',
        'file',
        '-i',
        'voice',
        '-protocol_whitelist',
        'file',
        '-stream_loop',
        '-1',
        '-i',
        'music',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=880:duration=1.5',
        '-f',
        'lavfi',
        '-i',
        'sine=frequency=1320:duration=1.5',
        '-filter_complex',
        `[0:a]adelay=1800:all=1[spoken];[1:a]volume=0.16,atrim=duration=${seconds},afade=t=out:st=${seconds - 4}:d=4[score];[2:a]afade=t=out:d=1.5[bell];[3:a]afade=t=out:d=1.5,adelay=500:all=1[chime];[spoken][score][bell][chime]amix=inputs=4:duration=longest:normalize=0,alimiter=limit=0.95[out]`,
        '-map',
        '[out]',
        ...(credit
          ? [
              '-metadata',
              `comment=${credit}`,
              '-metadata',
              `copyright=${credit}`,
            ]
          : []),
        '-t',
        String(seconds + 120),
        '-b:a',
        '128k',
        '-c:a',
        'libmp3lame',
        'play.mp3',
      ];
      await execute(binary, args, {
        cwd: dir,
        timeout: 180000,
        maxBuffer: 1024 * 1024,
      });
      return await readFile(join(dir, 'play.mp3'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);

/** Loops a pooled score to the film's length, with a soft start and ending. */
export const fitScore = traced(
  'fitScore',
  async (music: Buffer, seconds: number) => {
    if (!Number.isFinite(seconds) || seconds < 5 || seconds > 900)
      throw new Error('Invalid score length');
    const binary = await storyEncoder();
    if (!binary) throw new Error('Story audio requires FFmpeg');
    const dir = await mkdtemp(join(tmpdir(), 'score-'));
    try {
      await writeFile(join(dir, 'music'), music);
      await execute(
        binary,
        [
          '-nostdin',
          '-v',
          'error',
          '-protocol_whitelist',
          'file',
          '-stream_loop',
          '-1',
          '-i',
          'music',
          '-af',
          `afade=t=in:d=1,afade=t=out:st=${seconds - 4}:d=4`,
          '-t',
          String(seconds),
          '-b:a',
          '160k',
          '-c:a',
          'libmp3lame',
          'score.mp3',
        ],
        { cwd: dir, timeout: 180000, maxBuffer: 1024 * 1024 },
      );
      return await readFile(join(dir, 'score.mp3'));
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
);
