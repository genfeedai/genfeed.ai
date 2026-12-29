import type { ActivitySource, ModelProvider } from '@genfeedai/contracts';
import {
  ImageTaskModel,
  MusicTaskModel,
  VideoTaskModel,
} from '@genfeedai/contracts';
import type { GenerationBriefReference } from '@genfeedai/contracts/api-types/contracts/generation-brief.contract';
import type { GenerationExecutionDimensions } from '@genfeedai/contracts/interfaces';

// Step discriminated unions

export interface TextToImageStep {
  type: 'text-to-image';
  model: ImageTaskModel;
  prompt?: string;
  aspectRatio?: string;
}

export interface ImageToVideoStep {
  type: 'image-to-video';
  model: VideoTaskModel;
  prompt?: string;
  duration?: number;
  aspectRatio?: string;
  /** Required if this is the first step (no preceding T2I) */
  imageUrl?: string;
}

export interface TextToSpeechStep {
  type: 'text-to-speech';
  model: MusicTaskModel;
  voiceId: string;
  text?: string;
}

export interface TextToMusicStep {
  type: 'text-to-music';
  /**
   * Explicit music registry model key; strict when set. Omitted, the step
   * uses the brand/organization saved default, then the registry default.
   */
  model?: string;
  prompt?: string;
  duration?: number;
}

export type PipelineStep =
  | TextToImageStep
  | ImageToVideoStep
  | TextToSpeechStep
  | TextToMusicStep;

// Pipeline config

export type PublishMode = 'all' | 'final' | 'none';

type PipelineRunStatus =
  | 'pending'
  | 'running'
  | 'partial'
  | 'completed'
  | 'failed';

export interface PipelineConfigV2 {
  /**
   * The persona the run publishes as. Required whenever `publishMode` is not
   * `'none'`; brand content-plan runs act as the brand alone and omit it.
   */
  personaId?: string;
  organizationId: string;
  userId: string;
  brandId: string;
  steps: PipelineStep[];
  publishMode?: PublishMode; // default: 'final'
  idempotencyKey?: string;
  platforms?: string[];
  scheduledDate?: Date;
  prompt?: string; // global prompt (used as fallback for steps without one)
  /** Immutable semantic references resolved once for the whole run. */
  runReferences?: readonly GenerationBriefReference[];
}

export interface StepResult {
  url: string;
  contentType: string; // e.g. 'image/png', 'video/mp4', 'audio/mpeg'
}

/** Who a step runs for, and what it can fall back on. */
export interface StepExecutionContext {
  organizationId: string;
  /** Caller the step runs for; scopes the late media authorization. */
  userId: string;
  /** Names this step of this run, so a retry of it is charged once. */
  workloadId: string;
  /** Brand whose saved defaults apply to steps without an explicit model. */
  brandId?: string;
  previousResult?: StepResult;
  globalPrompt?: string;
  runReferences?: readonly GenerationBriefReference[];
}

// Step charges

interface PipelineChargeLabel {
  description: string;
  source: ActivitySource;
}

export interface PipelineStepPrice extends PipelineChargeLabel {
  credits: number;
}

export interface PipelineModelCharge extends PipelineChargeLabel {
  model: string;
  provider: ModelProvider;
  /** Output size, for a model priced by it. */
  providerInput?: Record<string, unknown>;
  size?: GenerationExecutionDimensions;
  usesOwnKey: boolean;
}

export interface PipelineMusicCharge {
  duration: number;
  model: string;
  provider: string;
  usesOwnKey: boolean;
}

// Pipeline result

export interface StepOutcome {
  stepIndex: number;
  step: PipelineStep;
  result?: StepResult;
  ingredientId?: string;
  error?: PipelineError;
}

export interface PipelineResultV2 {
  status: PipelineRunStatus;
  steps: StepOutcome[];
  postIds?: string[];
  timings?: {
    totalMs: number;
    stepTimingsMs: number[];
  };
}

// Structured errors

interface PipelineError {
  code: string;
  message: string;
  retryable: boolean;
  stage: string;
  provider?: string;
}
