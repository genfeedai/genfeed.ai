import type { IIngredient } from '@genfeedai/contracts/interfaces';
import type {
  RunInputText,
  RunText,
} from '@/features/workflows/props/run-detail.props';
import type {
  ExecutionNodeResult,
  ExecutionResult,
} from '@/features/workflows/services/workflow-api';
import {
  humanizeIdentifier,
  sortExecutionSteps,
} from '@/features/workflows/utils/execution-steps';

/** Keys where the text steps (LLM, rewriting, captions) return what they wrote. */
const TEXT_KEYS = ['content', 'text', 'caption', 'script'] as const;
/** This step only gathers what the others made, so it consumes nothing. */
const COLLECT_OUTPUT_TYPE = 'workflow.collect-output';
const MEDIA_URL_ID = /\/(?:images|videos)\/([^/?#]+)(?:[/?#]|$)/i;
/** Record ids: one word with at least one digit, long enough to be unique. */
const RECORD_ID = /^(?=.*\d)[\w-]{20,64}$/;
const URL_PATTERN = /^https?:\/\//i;
const MAX_REFERENCE_CANDIDATES = 50;

function readStrings(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (value === null || typeof value !== 'object') return [];
  return Object.values(value).flatMap(readStrings);
}

/** The text a step wrote, when it wrote any. */
export function getStepText(
  step: Pick<ExecutionNodeResult, 'output'>,
): string | null {
  for (const key of TEXT_KEYS) {
    const value = step.output?.[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return null;
}

/**
 * The texts a run ends with: what a step wrote and no later step used. A
 * prompt one step wrote for the next stays with its step.
 */
export function getRunTexts(execution: ExecutionResult): RunText[] {
  const steps = sortExecutionSteps(execution.nodeResults ?? []);
  const given = new Set(
    readStrings(execution.inputValues).map((value) => value.trim()),
  );
  const seen = new Set<string>();

  return steps.flatMap((step) => {
    const text = getStepText(step);
    if (!text || given.has(text) || seen.has(text)) return [];
    if (step.nodeType === COLLECT_OUTPUT_TYPE) return [];
    const isUsedLater = steps.some(
      (other) =>
        other.nodeId !== step.nodeId &&
        other.nodeType !== COLLECT_OUTPUT_TYPE &&
        readStrings(other.input).some((value) => value.includes(text)),
    );
    if (isUsedLater) return [];
    seen.add(text);
    return [{ nodeId: step.nodeId, text }];
  });
}

/** What a person typed or picked to start the run; ids and links stay out. */
export function getRunInputTexts(execution: ExecutionResult): RunInputText[] {
  return Object.entries(execution.inputValues ?? {}).flatMap(([key, value]) => {
    const text =
      typeof value === 'number'
        ? String(value)
        : typeof value === 'string'
          ? value.trim()
          : '';
    if (!text || RECORD_ID.test(text) || URL_PATTERN.test(text)) return [];
    return [{ key, label: humanizeIdentifier(key) ?? key, value: text }];
  });
}

/**
 * Ids that may be library assets the run was given: named in its inputs or
 * handled by a step, and not made by the run. The Library decides which of
 * them exist and which this viewer may see.
 */
export function getReferenceCandidateIds(
  execution: ExecutionResult,
  outputIds: readonly string[],
): string[] {
  const made = new Set(outputIds);
  const candidates = [
    execution.inputValues,
    ...(execution.nodeResults ?? []).flatMap((step) => [
      step.input,
      step.output,
    ]),
  ]
    .flatMap(readStrings)
    .flatMap((value) => {
      const id = value.match(MEDIA_URL_ID)?.[1] ?? value;
      return RECORD_ID.test(id) && !made.has(id) ? [id] : [];
    });
  return [...new Set(candidates)].slice(0, MAX_REFERENCE_CANDIDATES);
}

/** An asset that existed before the run started was given to it. */
export function isRunReference(
  ingredient: IIngredient,
  execution: ExecutionResult,
): boolean {
  return (
    Date.parse(String(ingredient.createdAt)) < Date.parse(execution.createdAt)
  );
}

/** A provider can answer after its run was already stopped. */
export function isFinishedAfterRun(
  step: Pick<ExecutionNodeResult, 'completedAt'>,
  execution: Pick<ExecutionResult, 'completedAt'>,
): boolean {
  if (!step.completedAt || !execution.completedAt) return false;
  // The run's own end is written a moment after its last step.
  const graceMs = 60_000;
  return (
    Date.parse(step.completedAt) - Date.parse(execution.completedAt) > graceMs
  );
}
