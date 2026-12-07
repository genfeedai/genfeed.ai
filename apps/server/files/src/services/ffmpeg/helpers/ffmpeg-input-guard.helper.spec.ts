import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  assertPlainMediaInputs,
  guardFfmpegArgs,
  hardenFfmpegArgs,
  isReferencingContainer,
} from '@files/services/ffmpeg/helpers/ffmpeg-input-guard.helper';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

describe('ffmpeg input guard', () => {
  describe('hardenFfmpegArgs', () => {
    it('puts the whitelist before a local input', () => {
      expect(
        hardenFfmpegArgs(['-ss', '1', '-i', '/tmp/a.mp4', '-y', 'o.mp4']),
      ).toEqual([
        '-ss',
        '1',
        '-protocol_whitelist',
        'file',
        '-i',
        '/tmp/a.mp4',
        '-y',
        'o.mp4',
      ]);
    });

    it('covers every local input', () => {
      expect(hardenFfmpegArgs(['-i', 'a.mp4', '-i', 'b.mp3', 'o.mp4'])).toEqual(
        [
          '-protocol_whitelist',
          'file',
          '-i',
          'a.mp4',
          '-protocol_whitelist',
          'file',
          '-i',
          'b.mp3',
          'o.mp4',
        ],
      );
    });

    it('keeps a whitelist the caller already set', () => {
      const args = ['-protocol_whitelist', 'file', '-i', 'a.mp4', 'o.mp4'];
      expect(hardenFfmpegArgs(args)).toEqual(args);
    });

    it('leaves remote inputs alone', () => {
      const args = ['-i', 'https://cdn.example.com/a.mp4', 'o.mp4'];
      expect(hardenFfmpegArgs(args)).toEqual(args);
    });

    it('leaves concat lists and generated sources alone', () => {
      const concat = ['-f', 'concat', '-safe', '0', '-i', 'list.txt', 'o.mp4'];
      const lavfi = ['-f', 'lavfi', '-i', 'color=c=black:s=64x64', 'o.mp4'];
      expect(hardenFfmpegArgs(concat)).toEqual(concat);
      expect(hardenFfmpegArgs(lavfi)).toEqual(lavfi);
    });

    it('does not let a concat flag on one input spare the next', () => {
      expect(
        hardenFfmpegArgs([
          '-f',
          'concat',
          '-i',
          'list.txt',
          '-i',
          'a.mp4',
          'o.mp4',
        ]),
      ).toEqual([
        '-f',
        'concat',
        '-i',
        'list.txt',
        '-protocol_whitelist',
        'file',
        '-i',
        'a.mp4',
        'o.mp4',
      ]);
    });

    it('treats a Windows drive path as local', () => {
      expect(hardenFfmpegArgs(['-i', 'C:\\media\\a.mp4', 'o.mp4'])).toContain(
        '-protocol_whitelist',
      );
    });

    it('does not change the arguments it was given', () => {
      const args = ['-i', 'a.mp4', 'o.mp4'];
      hardenFfmpegArgs(args);
      expect(args).toEqual(['-i', 'a.mp4', 'o.mp4']);
    });
  });

  describe('isReferencingContainer', () => {
    it.each([
      ['an HLS playlist', '#EXTM3U\n#EXT-X-VERSION:3\n'],
      ['an HLS playlist after a blank line', '\n#EXTM3U\n'],
      ['a concat list', 'ffconcat version 1.0\nfile a.mp4\n'],
      [
        'a DASH manifest',
        '<?xml version="1.0"?>\n<MPD xmlns="urn:mpeg:dash:schema:mpd:2011">',
      ],
      [
        'a Smooth Streaming manifest',
        '<SmoothStreamingMedia MajorVersion="2">',
      ],
    ])('flags %s', (_name, text) => {
      expect(isReferencingContainer(Buffer.from(text))).toBe(true);
    });

    it('accepts MP4, Matroska and WAV headers', () => {
      const mp4 = Buffer.concat([
        Buffer.from([0, 0, 0, 0x18]),
        Buffer.from('ftypisom'),
      ]);
      const mkv = Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81]);
      const wav = Buffer.from('RIFF\u0000\u0000\u0000\u0000WAVEfmt ');
      expect(isReferencingContainer(mp4)).toBe(false);
      expect(isReferencingContainer(mkv)).toBe(false);
      expect(isReferencingContainer(wav)).toBe(false);
    });
  });

  describe('assertPlainMediaInputs', () => {
    let directory: string;

    beforeEach(async () => {
      directory = await mkdtemp(path.join(tmpdir(), 'ffmpeg-guard-'));
    });

    afterEach(async () => {
      await rm(directory, { force: true, recursive: true });
    });

    it('rejects a playlist saved under a media name', async () => {
      const file = path.join(directory, 'clip.mp4');
      await writeFile(
        file,
        '#EXTM3U\n#EXTINF:1,\nhttp://example.invalid/x.ts\n',
      );

      await expect(
        assertPlainMediaInputs(['-i', file, 'o.mp4']),
      ).rejects.toThrow('playlist or manifest');
    });

    it('accepts a media file', async () => {
      const file = path.join(directory, 'clip.mp4');
      await writeFile(
        file,
        Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypisom')]),
      );

      await expect(
        assertPlainMediaInputs(['-i', file, 'o.mp4']),
      ).resolves.toBeUndefined();
    });

    it('does not read a concat list the product wrote', async () => {
      const file = path.join(directory, 'list.txt');
      await writeFile(file, "file 'a.mp4'\n");

      await expect(
        assertPlainMediaInputs([
          '-f',
          'concat',
          '-safe',
          '0',
          '-i',
          file,
          'o.mp4',
        ]),
      ).resolves.toBeUndefined();
    });

    it('leaves a missing file for ffmpeg to report', async () => {
      await expect(
        assertPlainMediaInputs([
          '-i',
          path.join(directory, 'missing.mp4'),
          'o.mp4',
        ]),
      ).resolves.toBeUndefined();
    });
  });

  it('guardFfmpegArgs checks the input and returns the hardened arguments', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'ffmpeg-guard-'));
    try {
      const file = path.join(directory, 'clip.mp4');
      await writeFile(file, Buffer.from('....ftypisom'));

      await expect(guardFfmpegArgs(['-i', file, 'o.mp4'])).resolves.toEqual([
        '-protocol_whitelist',
        'file',
        '-i',
        file,
        'o.mp4',
      ]);
    } finally {
      await rm(directory, { force: true, recursive: true });
    }
  });
});
