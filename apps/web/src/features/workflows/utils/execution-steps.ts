import { formatEnumLabel } from '@genfeedai/contracts';
import type { ExecutionStepLabel } from '@/features/workflows/props/execution-detail.props';
import type { ExecutionNodeResult } from '@/features/workflows/services/workflow-api';

const LOWER_TO_UPPER_PATTERN = /([a-z\d])([A-Z])/g;
const ACRONYM_TO_WORD_PATTERN = /([A-Z]+)([A-Z][a-z])/g;
const DIGIT_PATTERN = /\d/;
const INNER_STEP_PATTERN = /^(.+?)__(?:(\d+)__)?(.+)$/;

/** `workflow.collect-output` → `Collect Output`, `aiAvatarVideo` → `AI Avatar Video`. */
export function humanizeIdentifier(identifier: string): string | null {
  const name = identifier.slice(identifier.lastIndexOf('.') + 1);
  return formatEnumLabel(
    name
      .replace(LOWER_TO_UPPER_PATTERN, '$1 $2')
      .replace(ACRONYM_TO_WORD_PATTERN, '$1 $2'),
  );
}

/**
 * Authored ids (`landscapeMaster`) read as names; generated ids do not. A step
 * that ran once per scene is named after it: `draw__2__direct` → `Draw 2: Direct`.
 */
export function getStepIdLabel(nodeId: string): string | null {
  const [, start, position, step] = INNER_STEP_PATTERN.exec(nodeId) ?? [];
  if (start && step) {
    const name = [getStepIdLabel(start), position].filter(Boolean).join(' ');
    const label = step === start ? null : getStepIdLabel(step);
    return [name, label].filter(Boolean).join(': ') || null;
  }
  return DIGIT_PATTERN.test(nodeId) ? null : humanizeIdentifier(nodeId);
}

export function getExecutionStepLabel(
  step: Pick<ExecutionNodeResult, 'nodeId' | 'nodeType'>,
): ExecutionStepLabel {
  const idLabel = getStepIdLabel(step.nodeId);
  const typeLabel = humanizeIdentifier(step.nodeType);
  if (!idLabel || idLabel === typeLabel) {
    return { title: typeLabel ?? step.nodeId, typeLabel: null };
  }
  return { title: idLabel, typeLabel };
}

/** Steps in the order they ran; steps that never started come last. */
export function sortExecutionSteps(
  steps: readonly ExecutionNodeResult[],
): ExecutionNodeResult[] {
  const startOf = (step: ExecutionNodeResult): number =>
    step.startedAt ? Date.parse(step.startedAt) : Number.MAX_SAFE_INTEGER;
  return [...steps].sort((left, right) => startOf(left) - startOf(right));
}

export function getElapsedMs(
  startedAt?: string,
  completedAt?: string,
): number | undefined {
  if (!startedAt || !completedAt) {
    return undefined;
  }
  const elapsed = Date.parse(completedAt) - Date.parse(startedAt);
  return elapsed > 0 ? elapsed : undefined;
}
