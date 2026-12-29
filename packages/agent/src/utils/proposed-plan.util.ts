import type { AgentProposedPlan } from '@genfeedai/agent/models/agent-chat.model';

/** Heading, quote, bullet and ordered-list markers that open a line. */
const LEADING_MARKDOWN_MARKERS = /^(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+[.)]\s+)+/;

export interface ProposedPlanStep {
  /** Stable within the plan: its position among all steps, blanks included. */
  id: string;
  label: string;
}

/** The steps a plan lists, in order; blank or non-text steps drop out. */
export function getProposedPlanSteps(
  plan: AgentProposedPlan,
): ProposedPlanStep[] {
  return (plan.steps ?? []).flatMap((step, position) => {
    const label = typeof step.step === 'string' ? step.step.trim() : '';
    return label ? [{ id: `${plan.id}:step:${position}`, label }] : [];
  });
}

/** The card actions that decide a plan: approve it or send it back. */
export const PLAN_REVIEW_ACTIONS: ReadonlySet<string> = new Set([
  'approve_plan',
  'revise_plan',
]);

/** Whether the plan waits on a review; a plan with no status still does. */
export function isProposedPlanAwaitingApproval(
  plan: AgentProposedPlan | null | undefined,
): boolean {
  return (
    Boolean(plan) &&
    (plan?.status ?? 'awaiting_approval') === 'awaiting_approval'
  );
}

/** Whether the plan carries anything a reviewer can read. */
export function hasProposedPlanBody(plan: AgentProposedPlan): boolean {
  return (
    Boolean(plan.content?.trim()) ||
    Boolean(plan.explanation?.trim()) ||
    getProposedPlanSteps(plan).length > 0
  );
}

/**
 * One line that stands for the plan while its body is hidden: the
 * explanation, else the first step, else the first line of its text.
 */
export function getProposedPlanSummary(plan: AgentProposedPlan): string {
  const explanation = plan.explanation?.trim();
  if (explanation) {
    return explanation;
  }
  const [firstStep] = getProposedPlanSteps(plan);
  if (firstStep) {
    return firstStep.label;
  }
  const firstLine = (plan.content ?? '')
    .split('\n')
    .map((line) =>
      line
        .trim()
        .replace(LEADING_MARKDOWN_MARKERS, '')
        .replaceAll('**', '')
        .trim(),
    )
    .find(Boolean);
  return firstLine ?? '';
}
