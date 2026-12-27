import type { CredentialPlatform } from '@genfeedai/contracts';
import type {
  MediaProbe,
  MediaProbeFailure,
  MediaReadinessDiagnostic,
  MediaReadinessReport,
  MediaReadinessSpecProperty,
  PlatformMediaSpec,
  PublishingDiagnosticSeverity,
} from '@genfeedai/contracts/api-types/contracts';
import {
  getPlatformMediaSpec,
  getPlatformMediaSpecs,
  orientVideoSpec,
} from '@genfeedai/contracts/constants';
import type {
  IMediaReadinessAsset,
  IMediaReadinessEvaluationInput,
} from '@genfeedai/contracts/interfaces';

/**
 * Deterministic media readiness evaluation (#4878).
 *
 * Every limit and every block-versus-warn decision comes from the
 * `PLATFORM_MEDIA_SPECS` entry. This module only measures, compares and
 * renders — it never decides that a property is fatal. Adding a platform is a
 * seed-data change, not a change here.
 */

/** Raised when the probe, not the file, is at fault. */
const MEDIA_PROBE_UNAVAILABLE_CODE = 'media_probe_unavailable';
/** The attached file is a channel copy that is still being converted. */
const MEDIA_CONVERTING_CODE = 'media_converting';

type DiagnosticDraft = {
  actual: string;
  code: string;
  limit: string;
  message: string;
  property: MediaReadinessSpecProperty;
};

function resolveSeverity(
  spec: PlatformMediaSpec,
  property: MediaReadinessSpecProperty,
): PublishingDiagnosticSeverity {
  const severity =
    property === 'measurement'
      ? (spec.severities.measurement ?? spec.severities.probe)
      : spec.severities[property];
  return severity ?? spec.defaultSeverity;
}

function formatSeconds(seconds: number): string {
  return `${Math.round(seconds * 100) / 100}s`;
}

function formatBytes(bytes: number): string {
  const megabytes = bytes / (1024 * 1024);
  if (megabytes >= 1024) {
    return `${Math.round((megabytes / 1024) * 100) / 100}GB`;
  }
  return `${Math.round(megabytes * 100) / 100}MB`;
}

function formatBitrate(bitsPerSecond: number): string {
  return `${Math.round(bitsPerSecond / 10_000) / 100}Mbps`;
}

function formatRatio(width: number, height: number): string {
  return `${Math.round((width / height) * 1000) / 1000}:1`;
}

/**
 * ffprobe reports a container as a comma-joined family
 * (`mov,mp4,m4a,3gp,3g2,mj2`). Any member matching the spec counts as a match.
 */
function readContainerNames(container: string): string[] {
  return container
    .split(',')
    .map((name) => name.trim().toLowerCase())
    .filter((name) => name.length > 0);
}

function checkRange(params: {
  actual: number;
  format: (value: number) => string;
  max?: number;
  min?: number;
  noun: string;
  property: MediaReadinessSpecProperty;
}): DiagnosticDraft[] {
  const { actual, format, max, min, noun, property } = params;
  if (min !== undefined && actual < min) {
    return [
      {
        actual: format(actual),
        code: `media_${property}_below_minimum`,
        limit: `minimum ${format(min)}`,
        message: `${noun} ${format(actual)} is below the minimum of ${format(min)}. Export a version at ${format(min)} or more.`,
        property,
      },
    ];
  }
  if (max !== undefined && actual > max) {
    return [
      {
        actual: format(actual),
        code: `media_${property}_above_maximum`,
        limit: `maximum ${format(max)}`,
        message: `${noun} ${format(actual)} exceeds the maximum of ${format(max)}. Export a version at ${format(max)} or less.`,
        property,
      },
    ];
  }
  return [];
}

function checkAllowedValue(params: {
  actual: string;
  allowed: readonly string[];
  candidates: readonly string[];
  noun: string;
  property: MediaReadinessSpecProperty;
}): DiagnosticDraft[] {
  const { actual, allowed, candidates, noun, property } = params;
  if (allowed.length === 0) {
    return [];
  }
  if (candidates.some((candidate) => allowed.includes(candidate))) {
    return [];
  }
  return [
    {
      actual,
      code: `media_${property}_unsupported`,
      limit: allowed.join(', '),
      message: `${noun} "${actual}" is not accepted; supported: ${allowed.join(', ')}. Export a version using ${allowed.join(' or ')}.`,
      property,
    },
  ];
}

function checkAspectRatio(
  spec: PlatformMediaSpec,
  probe: MediaProbe,
): DiagnosticDraft[] {
  if (probe.width === null || probe.height === null) {
    return [];
  }

  const actualRatio = probe.width / probe.height;
  const range = spec.aspectRatioRange;
  if (range) {
    if (actualRatio >= range.min && actualRatio <= range.max) return [];
    const actual = formatRatio(probe.width, probe.height);
    return [
      {
        actual,
        code: 'media_aspect_ratio_out_of_tolerance',
        limit: range.label,
        message: `Aspect ratio ${actual} is outside the accepted range ${range.label}.`,
        property: 'aspectRatio',
      },
    ];
  }
  if (!spec.aspectRatios.length) return [];
  const deviations = spec.aspectRatios.map((ratio) => {
    const target = ratio.width / ratio.height;
    return {
      deviation: Math.abs(actualRatio - target) / target,
      label: ratio.label,
    };
  });
  const nearest = deviations.reduce((best, candidate) =>
    candidate.deviation < best.deviation ? candidate : best,
  );
  if (nearest.deviation <= spec.aspectRatioTolerance) {
    return [];
  }

  const accepted = spec.aspectRatios.map((ratio) => ratio.label).join(', ');
  const tolerancePercent = Math.round(spec.aspectRatioTolerance * 100);
  return [
    {
      actual: formatRatio(probe.width, probe.height),
      code: 'media_aspect_ratio_out_of_tolerance',
      limit: `${accepted} (±${tolerancePercent}%)`,
      message: `Aspect ratio ${formatRatio(probe.width, probe.height)} is outside the accepted ratios ${accepted} (±${tolerancePercent}%); nearest is ${nearest.label}.`,
      property: 'aspectRatio',
    },
  ];
}

/**
 * One spec constraint paired with the probe value that satisfies it.
 *
 * `isConstrained` false means the platform does not limit this property, so a
 * missing measurement is not worth reporting. When it is constrained and the
 * measurement is null, the check cannot run — that is reported as a
 * `measurement` diagnostic rather than silently passing, so incomplete probe
 * data never reads as a clean bill of health. A missing audio codec stays a
 * `probe` diagnostic: a silent video has no audio track to measure.
 */
type MeasuredCheck = {
  isConstrained: boolean;
  isMeasured: boolean;
  noun: string;
  property: MediaReadinessSpecProperty;
  run: () => DiagnosticDraft[];
};

function missingMeasurementDraft(check: MeasuredCheck): DiagnosticDraft {
  const isOptional = check.property === 'audioCodec';
  return {
    actual: 'unknown',
    code: `media_${check.property}_not_measured`,
    limit: `${check.noun.toLowerCase()} measurement required`,
    message: `${check.noun} could not be read from this asset's probe metadata, so the platform limit was not checked.${isOptional ? '' : ' Export the file again.'}`,
    property: isOptional ? 'probe' : 'measurement',
  };
}

function buildChecks(
  spec: PlatformMediaSpec,
  probe: MediaProbe,
): MeasuredCheck[] {
  return [
    {
      isConstrained: spec.maxWidth !== undefined || spec.minWidth !== undefined,
      isMeasured: probe.width !== null,
      noun: 'Width',
      property: 'width',
      run: () =>
        checkRange({
          actual: probe.width ?? 0,
          format: (value) => `${value}px`,
          max: spec.maxWidth,
          min: spec.minWidth,
          noun: 'Width',
          property: 'width',
        }),
    },
    {
      isConstrained:
        spec.maxHeight !== undefined || spec.minHeight !== undefined,
      isMeasured: probe.height !== null,
      noun: 'Height',
      property: 'height',
      run: () =>
        checkRange({
          actual: probe.height ?? 0,
          format: (value) => `${value}px`,
          max: spec.maxHeight,
          min: spec.minHeight,
          noun: 'Height',
          property: 'height',
        }),
    },
    {
      isConstrained:
        spec.maxDurationSeconds !== undefined ||
        spec.minDurationSeconds !== undefined,
      isMeasured: probe.durationSeconds !== null,
      noun: 'Duration',
      property: 'duration',
      run: () =>
        checkRange({
          actual: probe.durationSeconds ?? 0,
          format: formatSeconds,
          max: spec.maxDurationSeconds,
          min: spec.minDurationSeconds,
          noun: 'Duration',
          property: 'duration',
        }),
    },
    {
      isConstrained:
        spec.maxFileSizeBytes !== undefined ||
        spec.minFileSizeBytes !== undefined,
      isMeasured: probe.sizeBytes !== null,
      noun: 'File size',
      property: 'fileSize',
      run: () =>
        checkRange({
          actual: probe.sizeBytes ?? 0,
          format: formatBytes,
          max: spec.maxFileSizeBytes,
          min: spec.minFileSizeBytes,
          noun: 'File size',
          property: 'fileSize',
        }),
    },
    {
      isConstrained:
        spec.maxFrameRate !== undefined || spec.minFrameRate !== undefined,
      isMeasured: probe.frameRate !== null,
      noun: 'Frame rate',
      property: 'frameRate',
      run: () =>
        checkRange({
          actual: probe.frameRate ?? 0,
          format: (value) => `${Math.round(value * 100) / 100}fps`,
          max: spec.maxFrameRate,
          min: spec.minFrameRate,
          noun: 'Frame rate',
          property: 'frameRate',
        }),
    },
    {
      isConstrained: spec.maxVideoBitrate !== undefined,
      isMeasured: probe.videoBitrate !== null,
      noun: 'Video bitrate',
      property: 'videoBitrate',
      run: () =>
        checkRange({
          actual: probe.videoBitrate ?? 0,
          format: formatBitrate,
          max: spec.maxVideoBitrate,
          noun: 'Video bitrate',
          property: 'videoBitrate',
        }),
    },
    {
      isConstrained: spec.containers.length > 0,
      isMeasured: probe.container !== null,
      noun: 'Container',
      property: 'container',
      run: () =>
        checkAllowedValue({
          actual: probe.container ?? '',
          allowed: spec.containers,
          candidates: readContainerNames(probe.container ?? ''),
          noun: 'Container',
          property: 'container',
        }),
    },
    {
      isConstrained: spec.videoCodecs.length > 0,
      isMeasured: probe.videoCodec !== null,
      noun: 'Video codec',
      property: 'videoCodec',
      run: () =>
        checkAllowedValue({
          actual: probe.videoCodec ?? '',
          allowed: spec.videoCodecs,
          candidates: [(probe.videoCodec ?? '').toLowerCase()],
          noun: 'Video codec',
          property: 'videoCodec',
        }),
    },
    {
      isConstrained: spec.audioCodecs.length > 0,
      isMeasured: probe.audioCodec !== null,
      noun: 'Audio codec',
      property: 'audioCodec',
      run: () =>
        checkAllowedValue({
          actual: probe.audioCodec ?? '',
          allowed: spec.audioCodecs,
          candidates: [(probe.audioCodec ?? '').toLowerCase()],
          noun: 'Audio codec',
          property: 'audioCodec',
        }),
    },
    {
      isConstrained:
        Boolean(spec.aspectRatioRange) || spec.aspectRatios.length > 0,
      isMeasured: probe.width !== null && probe.height !== null,
      noun: 'Aspect ratio',
      property: 'aspectRatio',
      run: () => checkAspectRatio(spec, probe),
    },
  ];
}

function collectDrafts(
  spec: PlatformMediaSpec,
  probe: MediaProbe,
): DiagnosticDraft[] {
  return buildChecks(orientVideoSpec(spec, probe), probe).flatMap((check) => {
    if (!check.isConstrained) {
      return [];
    }
    return check.isMeasured ? check.run() : [missingMeasurementDraft(check)];
  });
}

function toDiagnostics(params: {
  asset: IMediaReadinessAsset;
  drafts: readonly DiagnosticDraft[];
  platform: CredentialPlatform;
  spec: PlatformMediaSpec;
}): MediaReadinessDiagnostic[] {
  return params.drafts.map((draft) => ({
    actual: draft.actual,
    assetId: params.asset.assetId,
    code: draft.code,
    kind: params.asset.kind,
    limit: draft.limit,
    message: `${params.platform}: ${draft.message}`,
    platform: params.platform,
    property: draft.property,
    severity: resolveSeverity(params.spec, draft.property),
  }));
}

const PROBE_FAILURE_DRAFTS: Record<MediaProbeFailure, DiagnosticDraft> = {
  too_large: {
    actual: 'too large to check',
    code: 'media_too_large_to_check',
    limit: 'file small enough to check before publishing',
    message:
      'This file is too large to check before publishing. Export a smaller version.',
    property: 'measurement',
  },
  unavailable: {
    actual: 'none',
    code: MEDIA_PROBE_UNAVAILABLE_CODE,
    limit: 'probe metadata required',
    message:
      'No probe metadata is available for this asset, so its media limits could not be checked.',
    property: 'probe',
  },
  unreadable: {
    actual: 'unreadable',
    code: 'media_unreadable',
    limit: 'readable media file',
    message:
      'This file could not be read as media; it may be damaged or incomplete. Export the file again.',
    property: 'measurement',
  },
};

/**
 * A copy without a file yet has no limits to check. Severity is fixed here
 * rather than taken from the spec: it describes the state of the copy, not a
 * platform limit. Approval accepts a running conversion; delivery waits for it
 * (`readConvertingDiagnostics`) and never sends the original instead.
 */
function conversionDiagnostics(
  asset: IMediaReadinessAsset,
  platform: CredentialPlatform,
): MediaReadinessDiagnostic[] {
  const base = {
    assetId: asset.assetId,
    kind: asset.kind,
    limit: 'finished conversion',
    platform,
    property: 'asset',
  } as const;
  if (asset.conversion?.state === 'processing') {
    return [
      {
        ...base,
        actual: 'converting',
        code: MEDIA_CONVERTING_CODE,
        message: `${platform}: This post uses a converted copy of the video. The conversion is still running.`,
        severity: 'warning',
      },
    ];
  }
  if (asset.conversion?.state === 'failed') {
    return [
      {
        ...base,
        actual: 'conversion failed',
        code: 'media_conversion_failed',
        message: `${platform}: The video could not be converted: ${asset.conversion.reason ?? 'unknown error'}`,
        severity: 'error',
      },
    ];
  }
  return [];
}

function evaluateAssetForPlatform(
  asset: IMediaReadinessAsset,
  platform: CredentialPlatform,
): MediaReadinessDiagnostic[] {
  if (asset.conversion && asset.conversion.state !== 'ready') {
    return conversionDiagnostics(asset, platform);
  }

  const spec = getPlatformMediaSpec(platform, asset.kind);
  if (!spec) {
    // No seeded spec for this platform and media kind: nothing deterministic
    // to assert. Channel capability validation still covers kind support.
    return [];
  }

  if (!asset.probe) {
    return toDiagnostics({
      asset,
      drafts: [PROBE_FAILURE_DRAFTS[asset.probeFailure ?? 'unavailable']],
      platform,
      spec,
    });
  }

  return toDiagnostics({
    asset,
    drafts: collectDrafts(spec, asset.probe),
    platform,
    spec,
  });
}

/** True when the platform has any seeded spec worth evaluating against. */
export function hasPlatformMediaSpecs(platform: CredentialPlatform): boolean {
  return getPlatformMediaSpecs(platform).length > 0;
}

/**
 * An attached id the tenant-scoped lookup did not return — missing, soft
 * deleted, or owned by another organization. The publish paths still hand that
 * id to the provider, so reporting nothing would let an unchecked asset read
 * as a clean result.
 *
 * Severity is fixed at `error` here rather than taken from a spec entry: this
 * is a request-integrity failure, not a platform limit, and the message stays
 * generic so it never discloses whether a cross-organization asset exists.
 */
function unresolvedAssetDiagnostics(
  assetId: string,
  platforms: readonly CredentialPlatform[],
): MediaReadinessDiagnostic[] {
  return platforms.map((platform) => ({
    actual: 'unresolved',
    assetId,
    code: 'media_asset_unresolved',
    kind: null,
    limit: 'asset must exist in this organization',
    message: `${platform}: Attached asset "${assetId}" could not be resolved, so its media limits could not be checked.`,
    platform,
    property: 'asset',
    severity: 'error',
  }));
}

export function evaluateMediaReadiness(
  input: IMediaReadinessEvaluationInput,
): MediaReadinessReport {
  const diagnostics = [
    ...input.assets.flatMap((asset) =>
      input.platforms.flatMap((platform) =>
        evaluateAssetForPlatform(asset, platform),
      ),
    ),
    ...(input.unresolvedAssetIds ?? []).flatMap((assetId) =>
      unresolvedAssetDiagnostics(assetId, input.platforms),
    ),
  ];

  return {
    checkedAt: new Date().toISOString(),
    diagnostics,
    isBlocked: diagnostics.some(
      (diagnostic) => diagnostic.severity === 'error',
    ),
  };
}

export function readBlockingDiagnostics(
  report: MediaReadinessReport,
): MediaReadinessDiagnostic[] {
  return report.diagnostics.filter(
    (diagnostic) => diagnostic.severity === 'error',
  );
}

export function readWarningDiagnostics(
  report: MediaReadinessReport,
): MediaReadinessDiagnostic[] {
  return report.diagnostics.filter(
    (diagnostic) => diagnostic.severity === 'warning',
  );
}

/**
 * Assets nobody could measure on a platform that refuses unmeasurable files.
 * Not blockers — the outage says nothing about the file — but delivery should
 * wait for the probe to come back before sending them unchecked.
 */
export function readUncheckedRequiredDiagnostics(
  report: MediaReadinessReport,
): MediaReadinessDiagnostic[] {
  return report.diagnostics.filter(
    ({ code, kind, platform }) =>
      code === MEDIA_PROBE_UNAVAILABLE_CODE &&
      kind !== null &&
      getPlatformMediaSpec(platform, kind)?.severities.measurement === 'error',
  );
}

/** Copies whose conversion has not finished: delivery must wait for them. */
export function readConvertingDiagnostics(
  report: MediaReadinessReport,
): MediaReadinessDiagnostic[] {
  return report.diagnostics.filter(
    ({ code }) => code === MEDIA_CONVERTING_CODE,
  );
}

export function formatMediaReadinessBlockers(
  diagnostics: readonly MediaReadinessDiagnostic[],
): string {
  return diagnostics.map((diagnostic) => diagnostic.message).join(' ');
}
