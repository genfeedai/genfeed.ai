import {
  evaluateMediaReadiness,
  formatMediaReadinessBlockers,
  hasPlatformMediaSpecs,
  readBlockingDiagnostics,
  readConvertingDiagnostics,
  readUncheckedRequiredDiagnostics,
  readWarningDiagnostics,
} from '@api/services/media-readiness/media-readiness.evaluator';
import { CredentialPlatform } from '@genfeedai/contracts';
import type {
  MediaProbe,
  MediaReadinessKind,
} from '@genfeedai/contracts/api-types/contracts';
import { getPlatformMediaSpec } from '@genfeedai/contracts/constants';
import type { IMediaReadinessAsset } from '@genfeedai/contracts/interfaces';

function probe(
  kind: MediaReadinessKind,
  overrides: Partial<MediaProbe> = {},
): MediaProbe {
  const base: MediaProbe =
    kind === 'video'
      ? {
          audioCodec: 'aac',
          container: 'mov,mp4,m4a,3gp,3g2,mj2',
          durationSeconds: 30,
          frameRate: 30,
          height: 1920,
          kind: 'video',
          probedAt: '2026-09-19T10:00:00.000Z',
          sizeBytes: 12 * 1024 * 1024,
          videoBitrate: 8_000_000,
          videoCodec: 'h264',
          width: 1080,
        }
      : {
          audioCodec: null,
          container: 'jpeg',
          durationSeconds: null,
          frameRate: null,
          height: 1350,
          kind: 'image',
          probedAt: '2026-09-19T10:00:00.000Z',
          sizeBytes: 2 * 1024 * 1024,
          videoBitrate: null,
          videoCodec: null,
          width: 1080,
        };
  return { ...base, ...overrides };
}

function asset(
  kind: MediaReadinessKind,
  overrides: Partial<MediaProbe> = {},
  assetId = 'asset-1',
): IMediaReadinessAsset {
  return { assetId, kind, probe: probe(kind, overrides) };
}

describe('evaluateMediaReadiness', () => {
  it('reports a copy still being converted without blocking it', () => {
    const report = evaluateMediaReadiness({
      assets: [
        {
          assetId: 'copy-1',
          conversion: { state: 'processing' },
          kind: 'video',
          probe: null,
        },
      ],
      platforms: [CredentialPlatform.INSTAGRAM],
    });

    expect(report.isBlocked).toBe(false);
    expect(readConvertingDiagnostics(report)).toHaveLength(1);
    expect(readUncheckedRequiredDiagnostics(report)).toEqual([]);
  });

  it('blocks a copy whose conversion failed and gives the reason', () => {
    const report = evaluateMediaReadiness({
      assets: [
        {
          assetId: 'copy-1',
          conversion: { reason: 'No usable file.', state: 'failed' },
          kind: 'video',
          probe: null,
        },
      ],
      platforms: [CredentialPlatform.INSTAGRAM],
    });

    expect(report.isBlocked).toBe(true);
    expect(
      formatMediaReadinessBlockers(readBlockingDiagnostics(report)),
    ).toContain('No usable file.');
  });

  it('passes a compliant reel with no diagnostics', () => {
    const report = evaluateMediaReadiness({
      assets: [asset('video')],
      platforms: [CredentialPlatform.INSTAGRAM],
    });

    expect(report.diagnostics).toEqual([]);
    expect(report.isBlocked).toBe(false);
  });

  it('blocks a video over the platform maximum duration, naming duration, actual and limit', () => {
    const report = evaluateMediaReadiness({
      assets: [asset('video', { durationSeconds: 1200 })],
      platforms: [CredentialPlatform.TIKTOK],
    });

    const blockers = readBlockingDiagnostics(report);
    expect(report.isBlocked).toBe(true);
    expect(blockers).toHaveLength(1);
    expect(blockers[0]).toEqual(
      expect.objectContaining({
        actual: '1200s',
        assetId: 'asset-1',
        code: 'media_duration_above_maximum',
        limit: 'maximum 600s',
        platform: CredentialPlatform.TIKTOK,
        property: 'duration',
        severity: 'error',
      }),
    );
    expect(formatMediaReadinessBlockers(blockers)).toContain('1200s');
  });

  it('blocks a video under the platform minimum duration', () => {
    const report = evaluateMediaReadiness({
      assets: [asset('video', { durationSeconds: 1 })],
      platforms: [CredentialPlatform.TIKTOK],
    });

    expect(readBlockingDiagnostics(report)[0]).toEqual(
      expect.objectContaining({
        code: 'media_duration_below_minimum',
        limit: 'minimum 3s',
        property: 'duration',
      }),
    );
  });

  it('takes aspect-ratio block-versus-warn from the spec entry, not from code', () => {
    const instagramImage = getPlatformMediaSpec(
      CredentialPlatform.INSTAGRAM,
      'image',
    );
    expect(instagramImage?.severities.aspectRatio).toBe('warning');
    expect(instagramImage?.defaultSeverity).toBe('error');

    const report = evaluateMediaReadiness({
      assets: [asset('image', { height: 360, width: 1440 })],
      platforms: [CredentialPlatform.INSTAGRAM],
    });

    const warnings = readWarningDiagnostics(report);
    expect(report.isBlocked).toBe(false);
    expect(warnings.map((diagnostic) => diagnostic.property)).toContain(
      'aspectRatio',
    );
    expect(warnings[0]?.limit).toContain('4:5');
  });

  it('accepts a ratio inside the spec tolerance', () => {
    const report = evaluateMediaReadiness({
      // 1082x1350 is 0.2% away from 4:5, inside Instagram's 5% tolerance.
      assets: [asset('image', { height: 1350, width: 1082 })],
      platforms: [CredentialPlatform.INSTAGRAM],
    });

    expect(
      report.diagnostics.filter(
        (diagnostic) => diagnostic.property === 'aspectRatio',
      ),
    ).toEqual([]);
  });

  it('blocks an oversized image on file size', () => {
    const report = evaluateMediaReadiness({
      assets: [asset('image', { sizeBytes: 12 * 1024 * 1024 })],
      platforms: [CredentialPlatform.INSTAGRAM],
    });

    expect(readBlockingDiagnostics(report)[0]).toEqual(
      expect.objectContaining({
        actual: '12MB',
        code: 'media_fileSize_above_maximum',
        limit: 'maximum 8MB',
        property: 'fileSize',
      }),
    );
  });

  it('matches any member of an ffprobe container family', () => {
    const report = evaluateMediaReadiness({
      assets: [asset('video', { container: 'mov,mp4,m4a,3gp,3g2,mj2' })],
      platforms: [CredentialPlatform.TWITTER],
    });

    expect(
      report.diagnostics.filter(
        (diagnostic) => diagnostic.property === 'container',
      ),
    ).toEqual([]);
  });

  it('blocks an unsupported video codec', () => {
    const report = evaluateMediaReadiness({
      assets: [asset('video', { durationSeconds: 60, videoCodec: 'vp9' })],
      platforms: [CredentialPlatform.TWITTER],
    });

    expect(
      readBlockingDiagnostics(report).map((diagnostic) => diagnostic.property),
    ).toContain('videoCodec');
  });

  it('reports a probe diagnostic at the spec severity when an asset has none', () => {
    const report = evaluateMediaReadiness({
      assets: [{ assetId: 'asset-9', kind: 'video', probe: null }],
      platforms: [CredentialPlatform.INSTAGRAM],
    });

    expect(report.isBlocked).toBe(false);
    expect(readWarningDiagnostics(report)[0]).toEqual(
      expect.objectContaining({
        code: 'media_probe_unavailable',
        property: 'probe',
        severity: 'warning',
      }),
    );
  });

  it('blocks a video under the documented LinkedIn file-size floor', () => {
    const report = evaluateMediaReadiness({
      assets: [
        asset('video', {
          container: 'mp4',
          durationSeconds: 30,
          sizeBytes: 40 * 1024,
        }),
      ],
      platforms: [CredentialPlatform.LINKEDIN],
    });

    expect(readBlockingDiagnostics(report)).toContainEqual(
      expect.objectContaining({
        code: 'media_fileSize_below_minimum',
        property: 'fileSize',
        severity: 'error',
      }),
    );
  });

  it('reports a constrained property with no measured value instead of passing it', () => {
    const report = evaluateMediaReadiness({
      assets: [asset('video', { durationSeconds: null })],
      platforms: [CredentialPlatform.TIKTOK],
    });

    expect(report.isBlocked).toBe(false);
    expect(readWarningDiagnostics(report)).toContainEqual(
      expect.objectContaining({
        actual: 'unknown',
        code: 'media_duration_not_measured',
        property: 'measurement',
        severity: 'warning',
      }),
    );
  });

  it('stays silent about a property the platform does not constrain', () => {
    // Instagram's image spec sets no duration or frame-rate limits, and a
    // still image measures neither.
    const report = evaluateMediaReadiness({
      assets: [asset('image')],
      platforms: [CredentialPlatform.INSTAGRAM],
    });

    expect(report.diagnostics).toEqual([]);
  });

  it('blocks an attached id that did not resolve, once per target platform', () => {
    const report = evaluateMediaReadiness({
      assets: [],
      platforms: [CredentialPlatform.TIKTOK, CredentialPlatform.TWITTER],
      unresolvedAssetIds: ['asset-missing'],
    });

    const blockers = readBlockingDiagnostics(report);
    expect(report.isBlocked).toBe(true);
    expect(blockers).toHaveLength(2);
    expect(blockers[0]).toEqual(
      expect.objectContaining({
        assetId: 'asset-missing',
        code: 'media_asset_unresolved',
        kind: null,
        property: 'asset',
        severity: 'error',
      }),
    );
  });

  it('keeps the unresolved-asset message free of existence detail', () => {
    const report = evaluateMediaReadiness({
      assets: [],
      platforms: [CredentialPlatform.TIKTOK],
      unresolvedAssetIds: ['asset-from-another-org'],
    });

    expect(report.diagnostics[0]?.message).not.toMatch(
      /organization|deleted|exists/i,
    );
  });

  it('stays silent for a platform and kind with no seeded spec', () => {
    const report = evaluateMediaReadiness({
      assets: [asset('audio')],
      platforms: [CredentialPlatform.SLACK, CredentialPlatform.TWITTER],
    });

    expect(report.diagnostics).toEqual([]);
  });

  it('evaluates every asset against every target platform', () => {
    const report = evaluateMediaReadiness({
      assets: [
        asset('video', { durationSeconds: 1200 }, 'asset-a'),
        asset('video', { durationSeconds: 1200 }, 'asset-b'),
      ],
      platforms: [CredentialPlatform.TIKTOK, CredentialPlatform.TWITTER],
    });

    const durationBlockers = readBlockingDiagnostics(report).filter(
      (diagnostic) => diagnostic.property === 'duration',
    );
    expect(durationBlockers).toHaveLength(4);
  });
});

describe('Instagram video limits', () => {
  function evaluateReel(
    overrides: Partial<MediaProbe>,
    platform: CredentialPlatform = CredentialPlatform.INSTAGRAM,
  ) {
    return evaluateMediaReadiness({
      assets: [asset('video', overrides)],
      platforms: [platform],
    });
  }

  it('blocks an excessive video bitrate and says what to export instead', () => {
    const report = evaluateReel({
      durationSeconds: 9,
      frameRate: 60,
      height: 2560,
      sizeBytes: 49_500_000,
      videoBitrate: 43_740_000,
      width: 1440,
    });

    expect(report.isBlocked).toBe(true);
    expect(report.diagnostics).toEqual([
      expect.objectContaining({
        actual: '43.74Mbps',
        code: 'media_videoBitrate_above_maximum',
        limit: 'maximum 25Mbps',
        severity: 'error',
      }),
    ]);
    expect(
      formatMediaReadinessBlockers(readBlockingDiagnostics(report)),
    ).toContain('Export a version at 25Mbps or less.');
  });

  it('passes a video exactly at the bitrate limit', () => {
    expect(evaluateReel({ videoBitrate: 25_000_000 }).diagnostics).toEqual([]);
  });

  it('blocks a video whose bitrate could not be measured', () => {
    const report = evaluateReel({ videoBitrate: null });

    expect(report.isBlocked).toBe(true);
    expect(report.diagnostics).toEqual([
      expect.objectContaining({
        code: 'media_videoBitrate_not_measured',
        property: 'measurement',
      }),
    ]);
  });

  it.each([
    CredentialPlatform.THREADS,
    CredentialPlatform.TIKTOK,
    CredentialPlatform.YOUTUBE,
  ])('does not apply the Instagram bitrate limit to %s', (platform) => {
    expect(
      evaluateReel({ videoBitrate: 43_740_000 }, platform).diagnostics,
    ).toEqual([]);
  });

  it.each([
    [CredentialPlatform.THREADS, 100_000_001, 'error'],
    [CredentialPlatform.LINKEDIN, 30_000_001, 'warning'],
  ] as const)(
    'applies the bitrate limit of %s',
    (platform, videoBitrate, severity) => {
      expect(evaluateReel({ videoBitrate }, platform).diagnostics).toEqual([
        expect.objectContaining({ property: 'videoBitrate', severity }),
      ]);
    },
  );

  it.each([
    ['unavailable', CredentialPlatform.INSTAGRAM, false, 1],
    ['unreadable', CredentialPlatform.INSTAGRAM, true, 0],
    ['too_large', CredentialPlatform.INSTAGRAM, true, 0],
    ['unavailable', CredentialPlatform.TIKTOK, false, 0],
    ['unreadable', CredentialPlatform.TIKTOK, false, 0],
    ['too_large', CredentialPlatform.TIKTOK, false, 0],
  ] as const)(
    'with probe failure %s on %s: blocked %s, %i held for another check',
    (probeFailure, platform, isBlocked, held) => {
      const report = evaluateMediaReadiness({
        assets: [
          { assetId: 'asset-1', kind: 'video', probe: null, probeFailure },
        ],
        platforms: [platform],
      });

      expect(report.diagnostics).toHaveLength(1);
      expect(report.isBlocked).toBe(isBlocked);
      expect(readUncheckedRequiredDiagnostics(report)).toHaveLength(held);
    },
  );
});

describe('hasPlatformMediaSpecs', () => {
  it('is true only for seeded platforms', () => {
    expect(hasPlatformMediaSpecs(CredentialPlatform.YOUTUBE)).toBe(true);
    expect(hasPlatformMediaSpecs(CredentialPlatform.SLACK)).toBe(false);
  });
});
