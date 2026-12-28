import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { UnreadableMediaException } from '@files/helpers/exceptions/unreadable-media.exception';
import type { BinaryValidationService } from '@files/services/ffmpeg/config/binary-validation.service';
import { FFmpegCoreService } from '@files/services/ffmpeg/services/ffmpeg-core.service';
import {
  isSpeechToTextTooLong,
  SPEECH_TO_TEXT_MAX_SECONDS,
  speechToTextCredits,
} from '@genfeedai/contracts/constants';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';

function isOnPath(binary: string): boolean {
  try {
    execFileSync(binary, ['-version'], { stdio: 'ignore', timeout: 5_000 });
    return true;
  } catch {
    return false;
  }
}
const describeRealFFmpeg = isOnPath('ffmpeg') ? describe : describe.skip;

describeRealFFmpeg('FFmpegCoreService speech length with real FFmpeg', () => {
  const core = new FFmpegCoreService(
    createMockLogger(),
    {
      getBinaryPaths: () => ({ ffmpegPath: 'ffmpeg', ffprobePath: 'ffprobe' }),
    } as unknown as BinaryValidationService,
    asConfigService({ get: () => undefined }),
  );
  const limit = SPEECH_TO_TEXT_MAX_SECONDS + 1;
  let dir: string;

  beforeAll(async () => {
    dir = await fs.mkdtemp(path.join(os.tmpdir(), 'genfeed-speech-'));
  });
  afterAll(async () => {
    await fs.rm(dir, { force: true, recursive: true });
  });

  function tone(name: string, seconds: number, args: string[] = []): string {
    const file = path.join(dir, name);
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-f', 'lavfi'],
      ...['-i', `sine=sample_rate=8000:duration=${seconds}`],
      ...args,
      file,
    ]);
    return file;
  }

  it.each([
    [1, 1],
    [30, 1],
    [31, 2],
  ])('reads a %s second MP3 as %s credits', async (seconds, credits) => {
    const measured = await core.measureAudioSeconds(
      tone(`${seconds}.mp3`, seconds),
      limit,
    );

    expect(measured).toBeCloseTo(seconds, 0);
    expect(speechToTextCredits(measured)).toBe(credits);
  });

  it('reads a browser recording, whose header has no length', async () => {
    const file = path.join(dir, 'recording.webm');
    // Written to a pipe, so the encoder cannot go back and fill in the length.
    await fs.writeFile(
      file,
      execFileSync('ffmpeg', [
        ...['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=31'],
        ...['-c:a', 'libopus', '-f', 'webm', 'pipe:1'],
      ]),
    );

    expect(await core.measureAudioSeconds(file, limit)).toBeCloseTo(31, 0);
  });

  it('takes exactly 30 minutes and refuses one second more', async () => {
    const exact = await core.measureAudioSeconds(
      tone('exact.wav', SPEECH_TO_TEXT_MAX_SECONDS),
      limit,
    );
    const over = await core.measureAudioSeconds(
      tone('over.wav', SPEECH_TO_TEXT_MAX_SECONDS + 1),
      limit,
    );

    expect(exact).toBe(SPEECH_TO_TEXT_MAX_SECONDS);
    expect(isSpeechToTextTooLong(exact)).toBe(false);
    expect(isSpeechToTextTooLong(over)).toBe(true);
  });

  it('stops decoding just past the limit', async () => {
    const measured = await core.measureAudioSeconds(
      tone('long.wav', 7200),
      limit,
    );

    expect(measured).toBeLessThan(limit + 1);
    expect(isSpeechToTextTooLong(measured)).toBe(true);
  });

  it('counts the track that is transcribed, not a short decoy before it', async () => {
    const file = path.join(dir, 'decoy.mkv');
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=1'],
      ...['-f', 'lavfi', '-i', 'anoisesrc=duration=40'],
      ...['-map', '0:a', '-map', '1:a', '-c:a', 'flac'],
      ...['-disposition:a:0', '0', '-disposition:a:1', 'default', file],
    ]);

    expect(await core.measureAudioSeconds(file, limit)).toBeCloseTo(40, 0);
  });

  it('refuses a file that is not audio, and a video with no sound', async () => {
    const text = path.join(dir, 'notes.mp3');
    await fs.writeFile(text, 'this is not audio');
    const silentVideo = path.join(dir, 'silent.mp4');
    execFileSync('ffmpeg', [
      ...['-v', 'error', '-f', 'lavfi'],
      ...['-i', 'color=red:size=64x64:duration=1', silentVideo],
    ]);

    for (const file of [text, silentVideo]) {
      await expect(core.measureAudioSeconds(file, limit)).rejects.toThrow(
        UnreadableMediaException,
      );
    }
  });
});
