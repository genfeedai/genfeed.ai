import { getActionDefinition } from '@genfeedai/actions';

export function resolveWorkflowStep(
  data: Record<string, unknown>,
  type?: string,
) {
  const config =
    data.config && typeof data.config === 'object' && 'actionId' in data.config
      ? data.config
      : undefined;
  const actionId =
    typeof data.actionId === 'string'
      ? data.actionId
      : typeof config?.actionId === 'string'
        ? config.actionId
        : type;
  const action = actionId ? getActionDefinition(actionId) : undefined;
  const label =
    typeof data.label === 'string' && data.label.trim()
      ? data.label
      : action?.label;

  return { label, category: action?.workflowCategory ?? 'processing' };
}
