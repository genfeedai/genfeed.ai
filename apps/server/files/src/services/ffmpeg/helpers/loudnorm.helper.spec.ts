import { describe, expect, it } from 'vitest';
import {
  buildLoudnormPass1Args,
  buildLoudnormPass2Args,
  parseLoudnormPass1Stats,
} from './loudnorm.helper';

describe('loudnorm.helper', () => {
  it('builds pass-1 args with -14 LUFS / -1.5 dBTP defaults and optional voice chain', () => {
    const args = buildLoudnormPass1Args('/tmp/in.mp4', {
      isVoiceChainEnabled: true,
    });
    expect(args).toContain('-vn');
    expect(args).toContain('null');
    const af = args[args.indexOf('-af') + 1];
    expect(af).toContain('highpass=f=80:poles=2');
    expect(af).toContain('acompressor=');
    expect(af).toContain('deesser=i=0.5');
    expect(af).toContain('loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json');
  });

  it('parses ffmpeg loudnorm pass-1 JSON summary from stderr', () => {
    const stderr = `[Parsed_loudnorm_0 @ 0x1] {\n\t"input_i" : "-18.42",\n\t"input_tp" : "-2.10",\n\t"input_lra" : "6.80",\n\t"input_thresh" : "-28.90",\n\t"target_offset" : "0.35"\n}`;
    expect(parseLoudnormPass1Stats(stderr)).toEqual({
      inputI: '-18.42',
      inputLra: '6.80',
      inputThresh: '-28.90',
      inputTp: '-2.10',
      targetOffset: '0.35',
    });
  });

  it('rejects non-finite loudness measurements such as -inf on silent streams', () => {
    const silentStderr = `[Parsed_loudnorm_0 @ 0x1] {\n\t"input_i" : "-inf",\n\t"input_tp" : "-inf",\n\t"input_lra" : "0.00",\n\t"input_thresh" : "-inf",\n\t"target_offset" : "inf"\n}`;
    expect(parseLoudnormPass1Stats(silentStderr)).toBeNull();
  });

  it('builds pass-2 args that copy video and optional subtitles while encoding 192k 48kHz AAC with linear two-pass loudnorm', () => {
    const stats = {
      inputI: '-18.42',
      inputLra: '6.80',
      inputThresh: '-28.90',
      inputTp: '-2.10',
      targetOffset: '0.35',
    };
    const args = buildLoudnormPass2Args('/tmp/in.mp4', '/tmp/out.mp4', stats);
    expect(args).toContain('0:s?');
    expect(args).toContain('-c:s');
    expect(args[args.indexOf('-c:s') + 1]).toBe('copy');
    expect(args).toContain('-c:v');
    expect(args[args.indexOf('-c:v') + 1]).toBe('copy');
    expect(args[args.indexOf('-c:a') + 1]).toBe('aac');
    expect(args[args.indexOf('-b:a') + 1]).toBe('192k');
    expect(args[args.indexOf('-ar') + 1]).toBe('48000');
    expect(args[args.indexOf('-af') + 1]).toContain(
      'measured_I=-18.42:measured_TP=-2.10:measured_LRA=6.80:measured_thresh=-28.90:offset=0.35:linear=true',
    );
  });

  it('gives a finished mix one gain and holds its peaks back', () => {
    const filter = (inputI: string | null) => {
      const args = buildLoudnormPass2Args(
        '/tmp/in.mp4',
        '/tmp/out.mp4',
        inputI === null
          ? null
          : {
              inputI,
              inputLra: '14.10',
              inputThresh: '-38.00',
              inputTp: '-6.00',
              targetOffset: '0.35',
            },
        { isMixPreserved: true },
      );
      return args[args.indexOf('-af') + 1];
    };
    expect(filter('-27.20')).toMatch(/^volume=13\.20dB,alimiter=limit=0\.841:/);
    expect(filter('-27.20')).not.toContain('loudnorm');
    expect(filter(null)).toMatch(/^volume=0\.00dB,/);
  });

  it('falls back to single-pass loudnorm when pass-1 stats are absent', () => {
    const args = buildLoudnormPass2Args('/tmp/in.mp4', '/tmp/out.mp4', null);
    expect(args[args.indexOf('-af') + 1]).toBe('loudnorm=I=-14:TP=-1.5:LRA=11');
  });
});
