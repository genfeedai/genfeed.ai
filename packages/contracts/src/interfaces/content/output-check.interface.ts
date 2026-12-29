import type {
  GenerationJudgeCheck,
  GenerationJudgeCheckCode,
} from './generation-harness.interface';

/**
 * - `passed`: every part ran and found nothing.
 * - `failed`: something was found.
 * - `unavailable`: nothing was found, and a part of the check did not run.
 */
export type OutputCheckState = 'failed' | 'passed' | 'unavailable';

/**
 * The part of a check that Genfeed pays a provider for. It runs only when the
 * person who starts the check accepts `maximumCostUsd`.
 */
export interface OutputCheckPaidPart {
  /** What the money buys, in a few words. */
  description: string;
  expectedCostUsd: number;
  maximumCostUsd: number;
  /** Null when nothing ran, or when the provider reports no price. */
  spentUsd: number | null;
  /** `not_started`: the cost was not accepted, so nothing was spent. */
  state: 'done' | 'not_started' | 'unavailable';
}

export type ScriptCheckFailureCode =
  | 'banned_wording'
  | 'empty'
  | 'missing_call_to_action'
  | 'off_topic'
  | 'too_long'
  | 'too_short'
  | 'unsupported_claim'
  | 'wrong_product';

export interface ScriptCheckFailure {
  code: ScriptCheckFailureCode;
  /** What is wrong, in a sentence a person can act on. */
  detail: string;
}

export interface ScriptCheckReport {
  failures: ScriptCheckFailure[];
  kind: 'script';
  /** Null when there is nothing a paid part could read. */
  paid: OutputCheckPaidPart | null;
  state: OutputCheckState;
}

export type OutputFileCheckCode =
  | GenerationJudgeCheckCode
  | 'blank'
  | 'duration'
  | 'shape'
  | 'shots'
  | 'silence'
  | 'sound'
  | 'words';

export type OutputFileCheck = Omit<GenerationJudgeCheck, 'code'> & {
  code: OutputFileCheckCode;
};

export interface OutputFileVerdict {
  checks: OutputFileCheck[];
  /**
   * The file is plainly unusable: it does not open, is blank, black, silent or
   * frozen from start to end, misses a planned shot or its sound, or is a voice
   * that misses words of its script.
   */
  isBroken: boolean;
  state: OutputCheckState;
}

export interface OutputFileCheckReport extends OutputFileVerdict {
  kind: 'clip' | 'finished_video' | 'image' | 'voice';
  /** Null for a file whose checks are all free. */
  paid: OutputCheckPaidPart | null;
}

/** The shape and length that were asked for; only what is given is compared. */
export interface RequestedFile {
  durationSeconds?: number;
  height?: number;
  width?: number;
}
