import { planChannelVideoConversion } from '@api/services/channel-video/channel-video-conversion.plan';
import {
  evaluateMediaReadiness,
  readBlockingDiagnostics,
} from '@api/services/media-readiness/media-readiness.evaluator';
import { CredentialPlatform } from '@genfeedai/contracts';
import type {
  MediaProbe,
  PlatformMediaSpec,
} from '@genfeedai/contracts/api-types/contracts';
import { getPlatformMediaSpec } from '@genfeedai/contracts/constants';

const INSTAGRAM = CredentialPlatform.INSTAGRAM;

function videoProbe(overrides: Partial<MediaProbe> = {}): MediaProbe {
  return {
    audioCodec: 'aac',
    container: 'mov,mp4,m4a,3gp,3g2,mj2',
    durationSeconds: 30,
    frameRate: 30,
    height: 1920,
    kind: 'video',
    probedAt: '2026-12-18T10:00:00.000Z',
    sizeBytes: 12 * 1024 * 1024,
    videoBitrate: 8_000_000,
    videoCodec: 'h264',
    width: 1080,
    ...overrides,
  };
}

function plan(overrides: Partial<MediaProbe>, platform = INSTAGRAM) {
  const probe = videoProbe(overrides);
  const report = evaluateMediaReadiness({
    assets: [{ assetId: 'video-1', kind: 'video', probe }],
    platforms: [platform],
  });
  const blockers = readBlockingDiagnostics(report);
  return {
    blockers,
    target: planChannelVideoConversion({
      blockers,
      probe,
      spec: getPlatformMediaSpec(platform, 'video'),
    }),
  };
}

describe('planChannelVideoConversion', () => {
  it.each<[string, Partial<MediaProbe>]>([
    ['bitrate', { videoBitrate: 43_700_000 }],
    ['width', { height: 3840, width: 2160 }],
    ['video codec', { videoCodec: 'vp9' }],
    ['audio codec', { audioCodec: 'opus' }],
    ['container', { container: 'matroska,webm' }],
    ['frame rate above the maximum', { frameRate: 90 }],
    ['frame rate below the minimum', { frameRate: 15 }],
    ['file size', { sizeBytes: 400 * 1024 * 1024 }],
  ])('converts a video off-spec by %s', (_name, overrides) => {
    const { blockers, target } = plan(overrides);

    expect(blockers).toHaveLength(1);
    expect(target).toMatchObject({ maxWidth: 1920 });
    expect(target?.maxVideoBitrate).toBeLessThan(25_000_000);
  });

  it('only sets a frame rate when the measured one is outside the limits', () => {
    expect(plan({ videoBitrate: 43_700_000 }).target?.frameRate).toBe(
      undefined,
    );
    expect(plan({ frameRate: 90 }).target?.frameRate).toBe(60);
    expect(plan({ frameRate: 15 }).target?.frameRate).toBe(23);
  });

  it('lowers the bitrate until a long video fits the file size', () => {
    const durationSeconds = 600;
    const { target } = plan({
      durationSeconds,
      sizeBytes: 900 * 1024 * 1024,
      videoBitrate: 12_000_000,
    });

    const bits =
      ((target?.maxVideoBitrate ?? Number.POSITIVE_INFINITY) +
        (target?.audioBitrate ?? 0)) *
      durationSeconds;
    expect(bits / 8).toBeLessThan(300 * 1024 * 1024);
  });

  it.each<[string, Partial<MediaProbe>]>([
    ['too long', { durationSeconds: 20 * 60 }],
    ['too short', { durationSeconds: 1 }],
    [
      'too long and above the bitrate',
      { durationSeconds: 20 * 60, videoBitrate: 43_700_000 },
    ],
  ])('never converts a video that is %s', (_name, overrides) => {
    const { blockers, target } = plan(overrides);

    expect(blockers.length).toBeGreaterThan(0);
    expect(target).toBeNull();
  });

  it('never upscales, reshapes or crushes a video', () => {
    const spec: PlatformMediaSpec = {
      ...(getPlatformMediaSpec(INSTAGRAM, 'video') as PlatformMediaSpec),
      minWidth: 720,
      severities: {},
    };
    const decide = (probe: MediaProbe, current = spec) => {
      const blocker = (code: string, property: 'aspectRatio' | 'width') => ({
        actual: '1px',
        assetId: 'video-1',
        code,
        kind: 'video' as const,
        limit: '2px',
        message: code,
        platform: INSTAGRAM,
        property,
        severity: 'error' as const,
      });
      return {
        shape: planChannelVideoConversion({
          blockers: [blocker('media_aspect_ratio_unsupported', 'aspectRatio')],
          probe,
          spec: current,
        }),
        small: planChannelVideoConversion({
          blockers: [blocker('media_width_below_minimum', 'width')],
          probe,
          spec: current,
        }),
        tiny: planChannelVideoConversion({
          blockers: [blocker('media_width_above_maximum', 'width')],
          probe,
          spec: { ...current, maxFileSizeBytes: 1024 * 1024 },
        }),
      };
    };

    expect(decide(videoProbe())).toEqual({
      shape: null,
      small: null,
      tiny: null,
    });
  });

  it('leaves a compliant video alone', () => {
    expect(plan({})).toEqual({ blockers: [], target: null });
  });

  it.each<[string, CredentialPlatform, Partial<MediaProbe>, object]>([
    [
      'Threads bitrate',
      CredentialPlatform.THREADS,
      { videoBitrate: 120_000_000 },
      { maxVideoBitrate: 80_000_000, maxWidth: 1920 },
    ],
    [
      'TikTok height',
      CredentialPlatform.TIKTOK,
      { height: 7680, width: 4320 },
      { maxHeight: 4096, maxWidth: 4096 },
    ],
    [
      'LinkedIn height',
      CredentialPlatform.LINKEDIN,
      { height: 3840, width: 2160 },
      { maxHeight: 2304, maxVideoBitrate: 24_000_000, maxWidth: 4096 },
    ],
    [
      'LinkedIn container',
      CredentialPlatform.LINKEDIN,
      { container: 'matroska,webm' },
      { maxHeight: 2304 },
    ],
  ])('converts for %s', (_name, platform, overrides, expected) => {
    expect(plan(overrides, platform).target).toMatchObject(expected);
  });

  it('only warns above the LinkedIn bitrate, which its API page does not state', () => {
    expect(
      plan({ videoBitrate: 43_700_000 }, CredentialPlatform.LINKEDIN),
    ).toEqual({ blockers: [], target: null });
  });

  it('refuses a shape that shrinking would push under the minimum', () => {
    const { blockers, target } = plan(
      { height: 400, width: 5000 },
      CredentialPlatform.TIKTOK,
    );

    expect(blockers.map(({ property }) => property)).toEqual(['width']);
    expect(target).toBeNull();
  });

  it('passes portrait and landscape X video and converts larger originals without changing orientation', () => {
    const x = CredentialPlatform.TWITTER;
    expect(
      plan({ width: 720, height: 1280, durationSeconds: 1200 }, x),
    ).toEqual({ blockers: [], target: null });
    expect(plan({ width: 1280, height: 720 }, x)).toEqual({
      blockers: [],
      target: null,
    });
    expect(
      plan({ durationSeconds: 0.5 }, x).target?.maxVideoBitrate,
    ).toBeLessThan(2 ** 31);
    expect(plan({}, x).target).toMatchObject({
      maxHeight: 1280,
      maxWidth: 1024,
    });
    expect(plan({ width: 1920, height: 1080 }, x).target).toMatchObject({
      maxHeight: 1024,
      maxWidth: 1280,
    });
  });

  it('refuses X video beyond the shape and duration boundaries without trimming or cropping', () => {
    const x = CredentialPlatform.TWITTER;
    for (const overrides of [
      { width: 300, height: 901 },
      { width: 901, height: 300 },
      { durationSeconds: 1201 },
      { durationSeconds: 0.4 },
    ]) {
      const result = plan(overrides, x);
      expect(result.blockers.length).toBeGreaterThan(0);
      expect(result.target).toBeNull();
    }
    expect(plan({ width: 300, height: 900 }, x).blockers).toEqual([]);
  });
});
