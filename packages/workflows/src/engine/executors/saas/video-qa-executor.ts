import { isRecord } from '@genfeedai/contracts/constants/type-guards.constant';
import type {
  VideoContinuityClipFinding,
  VideoContinuityQaReport,
  VideoContinuityQaSkipReason,
} from '@genfeedai/contracts/interfaces';
import {
  createNotAssessedContinuityDimension,
  VIDEO_CONTINUITY_QA_SCHEMA_VERSION,
} from '@genfeedai/contracts/interfaces';
import type { VideoQaReport } from '@genfeedai/contracts/types';
import { PermanentExecutionError } from '../../execution/execution-error';
import type { ExecutableNode } from '../../types';
import {
  BaseExecutor,
  type ExecutorInput,
  type ExecutorOutput,
} from '../base-executor';
import {
  buildVideoQaReport,
  DEFAULT_VIDEO_QA_BLACK_DURATION_SECONDS,
  DEFAULT_VIDEO_QA_FREEZE_DURATION_SECONDS,
  DEFAULT_VIDEO_QA_LOUDNESS_TARGET_LUFS,
  DEFAULT_VIDEO_QA_LOUDNESS_TOLERANCE_LUFS,
  type VideoQaInspectionRaw,
} from './video-qa-report';
import { videoQaSignalPolicySchema } from './video-qa-signals';

export interface VideoQaExecutorOutput extends VideoQaReport {
  continuityQa?: VideoContinuityQaReport | null;
  report: VideoQaReport;
  video: string | null;
}

export type CharacterContinuityGateDecision =
  | { blocked: false }
  | { blocked: true; reason: string };

/**
 * Identity-lock clip-chain gates the next generate and stitch on character
 * continuity. Outfit/product findings stay advisory. Non-identity runs leave
 * the gate off so a missing sheet cannot fake a pass or block the chain.
 */
export function shouldBlockCharacterContinuityGate(args: {
  continuityQa: VideoContinuityQaReport | null | undefined;
  decodePassed: boolean;
  isCharacterGateEnabled: boolean;
}): CharacterContinuityGateDecision {
  if (!args.isCharacterGateEnabled) {
    return { blocked: false };
  }
  if (!args.decodePassed) {
    return {
      blocked: true,
      reason: 'Video decode QA failed before character continuity could pass.',
    };
  }

  const report = args.continuityQa;
  if (!report) {
    return {
      blocked: true,
      reason: 'Character continuity QA did not produce a report.',
    };
  }
  if (report.skipReason) {
    return {
      blocked: true,
      reason: `Character continuity QA skipped (${report.skipReason}).`,
    };
  }

  const verdict = report.clips[0]?.character.verdict;
  if (verdict === 'consistent') {
    return { blocked: false };
  }

  return {
    blocked: true,
    reason: `Character continuity QA is ${verdict ?? 'not_assessed'}.`,
  };
}

export type VideoQaProcessor = (params: {
  organizationId: string;
  videoUrl: string;
  isContactSheetEnabled: boolean;
  blackDurationSeconds: number;
  freezeDurationSeconds: number;
}) => Promise<VideoQaInspectionRaw>;

export type VideoQaContinuityResolver = (params: {
  characterReferenceUrls: string[];
  contactSheetUrl: string;
  organizationId: string;
  productReferenceUrls: string[];
  runId: string;
  videoUrl: string;
}) => Promise<{
  finding?: VideoContinuityClipFinding;
  modelKey?: string;
  skipReason?: VideoContinuityQaSkipReason;
}>;

function resolveVideoUrl(value: unknown): string {
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }

  if (isRecord(value)) {
    const candidates = [value.videoUrl, value.video, value.url, value.mediaUrl];
    for (const candidate of candidates) {
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        return candidate.trim();
      }
      if (isRecord(candidate) && typeof candidate.videoUrl === 'string') {
        return candidate.videoUrl;
      }
    }
  }

  throw new Error('Missing required input: video');
}

function readOptionalNumber(
  config: Record<string, unknown>,
  key: string,
): number | null {
  const value = config[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function readOptionalBoolean(
  config: Record<string, unknown>,
  key: string,
): boolean | null {
  const value = config[key];
  return typeof value === 'boolean' ? value : null;
}

function isPositiveNumber(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isFiniteNumber(value: unknown): boolean {
  return typeof value === 'number' && Number.isFinite(value);
}

/**
 * Video QA Executor
 *
 * Deterministic FFmpeg/ffprobe inspection with optional advisory continuity.
 * Failed checks return a structured report with passed: false and do not
 * forward the source video.
 *
 * Node Type: videoQa
 */
export class VideoQaExecutor extends BaseExecutor {
  readonly nodeType = 'videoQa';
  private processor: VideoQaProcessor | null = null;
  private continuityResolver: VideoQaContinuityResolver | null = null;

  setProcessor(processor: VideoQaProcessor): void {
    this.processor = processor;
  }

  setContinuityResolver(resolver: VideoQaContinuityResolver): void {
    this.continuityResolver = resolver;
  }

  validate(node: ExecutableNode): { valid: boolean; errors: string[] } {
    const baseValidation = super.validate(node);
    const errors = [...baseValidation.errors];

    const loudnessTarget = node.config.loudnessTargetLufs;
    if (loudnessTarget !== undefined && !isFiniteNumber(loudnessTarget)) {
      errors.push('loudnessTargetLufs must be a finite number');
    }

    const loudnessTolerance = node.config.loudnessToleranceLufs;
    if (
      loudnessTolerance !== undefined &&
      (!isFiniteNumber(loudnessTolerance) || (loudnessTolerance as number) < 0)
    ) {
      errors.push('loudnessToleranceLufs must be a number >= 0');
    }

    for (const field of [
      'freezeDurationSeconds',
      'blackDurationSeconds',
    ] as const) {
      const value = node.config[field];
      if (value !== undefined && !isPositiveNumber(value)) {
        errors.push(`${field} must be a number greater than 0`);
      }
    }

    for (const field of [
      'expectedDurationSeconds',
      'expectedWidth',
      'expectedHeight',
      'expectedFrameRate',
    ] as const) {
      const value = node.config[field];
      if (value !== undefined && value !== null && !isPositiveNumber(value)) {
        errors.push(`${field} must be a positive number when set`);
      }
    }

    return {
      errors,
      valid: errors.length === 0,
    };
  }

  estimateCost(_node: ExecutableNode): number {
    return 1;
  }

  async execute(input: ExecutorInput): Promise<ExecutorOutput> {
    const { node, inputs, context } = input;

    if (!this.processor) {
      throw new Error('Video QA processor not configured');
    }

    const configuredVideoInputKey =
      typeof node.config.inputVideoKey === 'string'
        ? node.config.inputVideoKey
        : undefined;
    const videoValue = inputs.has('video')
      ? inputs.get('video')
      : (inputs.get('videoUrl') ??
        (configuredVideoInputKey
          ? (inputs.get(configuredVideoInputKey) ??
            node.config[configuredVideoInputKey])
          : undefined) ??
        node.config.inputVideo);
    const videoUrl = resolveVideoUrl(videoValue);

    const loudnessTargetLufs = this.getOptionalConfig<number>(
      node.config,
      'loudnessTargetLufs',
      DEFAULT_VIDEO_QA_LOUDNESS_TARGET_LUFS,
    );
    const loudnessToleranceLufs = this.getOptionalConfig<number>(
      node.config,
      'loudnessToleranceLufs',
      DEFAULT_VIDEO_QA_LOUDNESS_TOLERANCE_LUFS,
    );
    const blackDurationSeconds = this.getOptionalConfig<number>(
      node.config,
      'blackDurationSeconds',
      DEFAULT_VIDEO_QA_BLACK_DURATION_SECONDS,
    );
    const freezeDurationSeconds = this.getOptionalConfig<number>(
      node.config,
      'freezeDurationSeconds',
      DEFAULT_VIDEO_QA_FREEZE_DURATION_SECONDS,
    );
    const isContactSheetEnabled = this.getOptionalConfig<boolean>(
      node.config,
      'isContactSheetEnabled',
      false,
    );
    const isContinuityQaEnabled = this.getOptionalConfig<boolean>(
      node.config,
      'isContinuityQaEnabled',
      false,
    );
    const characterReferenceUrls = readStringArray(
      inputs.get('characterReferenceUrls') ??
        node.config.characterReferenceUrls,
    );
    const productReferenceUrls = readStringArray(
      inputs.get('productReferenceUrls') ?? node.config.productReferenceUrls,
    );

    const inspection = await this.processor({
      blackDurationSeconds,
      freezeDurationSeconds,
      isContactSheetEnabled: isContactSheetEnabled || isContinuityQaEnabled,
      organizationId: context.organizationId,
      videoUrl,
    });

    const report = buildVideoQaReport({
      contract: {
        ...videoQaSignalPolicySchema.parse(node.config),
        expectedDurationSeconds: readOptionalNumber(
          node.config,
          'expectedDurationSeconds',
        ),
        expectedFrameRate: readOptionalNumber(node.config, 'expectedFrameRate'),
        expectedHeight: readOptionalNumber(node.config, 'expectedHeight'),
        expectedWidth: readOptionalNumber(node.config, 'expectedWidth'),
        hasExpectedAudio: readOptionalBoolean(node.config, 'hasExpectedAudio'),
        loudnessTargetLufs,
        loudnessToleranceLufs,
      },
      inspection,
    });
    const continuityQa = isContinuityQaEnabled
      ? await this.resolveContinuityQa({
          characterReferenceUrls,
          contactSheetUrl: inspection.contactSheetUrl,
          organizationId: context.organizationId,
          productReferenceUrls,
          projectId: context.workflowId,
          runId: context.runId,
          videoUrl,
        })
      : null;
    const isCharacterGateEnabled = this.getOptionalConfig<boolean>(
      node.config,
      'isContinuityCharacterGateEnabled',
      false,
    );
    const gate = shouldBlockCharacterContinuityGate({
      continuityQa,
      decodePassed: report.passed,
      isCharacterGateEnabled,
    });

    const output: VideoQaExecutorOutput = {
      ...report,
      continuityQa,
      report,
      video: report.passed && !gate.blocked ? videoUrl : null,
    };

    if (gate.blocked) {
      throw new PermanentExecutionError(gate.reason, { output });
    }

    return {
      data: output,
      metadata: {
        continuityStatus: continuityQa?.status,
        failureCount: report.failures.length,
        passed: report.passed,
      },
    };
  }

  private async resolveContinuityQa(params: {
    characterReferenceUrls: string[];
    contactSheetUrl: string | null;
    organizationId: string;
    productReferenceUrls: string[];
    projectId: string;
    runId: string;
    videoUrl: string;
  }): Promise<VideoContinuityQaReport> {
    const completedAt = new Date().toISOString();
    const referenceAssetIds = {
      character: params.characterReferenceUrls,
      product: params.productReferenceUrls,
    };
    const base = {
      completedAt,
      projectId: params.projectId,
      referenceAssetIds,
      runId: params.runId,
      schemaVersion: VIDEO_CONTINUITY_QA_SCHEMA_VERSION,
    } as const;

    if (
      params.characterReferenceUrls.length === 0 &&
      params.productReferenceUrls.length === 0
    ) {
      return buildSkippedContinuityReport(
        base,
        'canonical_references_unavailable',
      );
    }
    if (!this.continuityResolver) {
      return buildSkippedContinuityReport(
        base,
        'continuity_resolver_unavailable',
      );
    }
    const contactSheetUrl = params.contactSheetUrl;
    if (!contactSheetUrl) {
      const finding = createExtractionFailureFinding(params.videoUrl);
      return {
        ...base,
        clips: [finding],
        status: 'partial',
        summary: summarizeContinuityClips([finding]),
      };
    }

    try {
      const result = await this.continuityResolver({
        characterReferenceUrls: params.characterReferenceUrls,
        contactSheetUrl,
        organizationId: params.organizationId,
        productReferenceUrls: params.productReferenceUrls,
        runId: params.runId,
        videoUrl: params.videoUrl,
      });
      if (result.skipReason) {
        return buildSkippedContinuityReport(base, result.skipReason);
      }
      if (!result.finding || !result.modelKey) {
        throw new Error('Continuity resolver returned no finding');
      }
      return {
        ...base,
        clips: [result.finding],
        modelKey: result.modelKey,
        status: result.finding.errors.length > 0 ? 'partial' : 'completed',
        summary: summarizeContinuityClips([result.finding]),
      };
    } catch (error: unknown) {
      const finding = createModelFailureFinding(
        { contactSheetUrl, videoUrl: params.videoUrl },
        error,
      );
      return {
        ...base,
        clips: [finding],
        status: 'partial',
        summary: summarizeContinuityClips([finding]),
      };
    }
  }
}

export function createVideoQaExecutor(
  processor?: VideoQaProcessor,
  continuityResolver?: VideoQaContinuityResolver,
): VideoQaExecutor {
  const executor = new VideoQaExecutor();
  if (processor) {
    executor.setProcessor(processor);
  }
  if (continuityResolver) {
    executor.setContinuityResolver(continuityResolver);
  }
  return executor;
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter(
        (entry): entry is string =>
          typeof entry === 'string' && entry.trim().length > 0,
      )
    : [];
}

function buildSkippedContinuityReport(
  base: Pick<
    VideoContinuityQaReport,
    | 'completedAt'
    | 'projectId'
    | 'referenceAssetIds'
    | 'runId'
    | 'schemaVersion'
  >,
  skipReason: NonNullable<VideoContinuityQaReport['skipReason']>,
): VideoContinuityQaReport {
  return {
    ...base,
    clips: [],
    skipReason,
    status: 'skipped',
    summary: {
      assessedClipCount: 0,
      driftClipCount: 0,
      errorClipCount: 0,
      totalClipCount: 0,
    },
  };
}

function createExtractionFailureFinding(
  videoUrl: string,
): VideoContinuityClipFinding {
  const unavailable = createNotAssessedContinuityDimension(
    'Representative frames could not be extracted.',
  );
  return {
    character: unavailable,
    clipId: 'workflow-video',
    clipIndex: 0,
    errors: [
      {
        code: 'FRAME_EXTRACTION_FAILED',
        message: 'Video QA did not return a contact sheet.',
      },
    ],
    evidenceFrames: [],
    outfit: unavailable,
    product: unavailable,
    videoUrl,
  };
}

function createModelFailureFinding(
  params: { contactSheetUrl: string; videoUrl: string },
  error: unknown,
): VideoContinuityClipFinding {
  const unavailable = createNotAssessedContinuityDimension(
    'The vision comparison could not be completed.',
  );
  return {
    character: unavailable,
    clipId: 'workflow-video',
    clipIndex: 0,
    errors: [
      {
        code: 'MODEL_FAILED',
        message: error instanceof Error ? error.message : 'Vision model failed',
      },
    ],
    evidenceFrames: [{ kind: 'contact_sheet', url: params.contactSheetUrl }],
    outfit: unavailable,
    product: unavailable,
    videoUrl: params.videoUrl,
  };
}

function summarizeContinuityClips(clips: VideoContinuityClipFinding[]) {
  return {
    assessedClipCount: clips.filter((clip) =>
      [clip.character, clip.outfit, clip.product].some(
        (finding) => finding.verdict !== 'not_assessed',
      ),
    ).length,
    driftClipCount: clips.filter((clip) =>
      [clip.character, clip.outfit, clip.product].some(
        (finding) => finding.verdict === 'drift',
      ),
    ).length,
    errorClipCount: clips.filter((clip) => clip.errors.length > 0).length,
    totalClipCount: clips.length,
  };
}
