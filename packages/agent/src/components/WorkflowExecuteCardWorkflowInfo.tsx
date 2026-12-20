import type { AgentUiActionOf } from '@genfeedai/agent/models/agent-chat.model';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import UsageCostNote from '@ui/feedback/usage-cost-note/UsageCostNote';
import type { ReactElement } from 'react';

type WorkflowExecuteCardWorkflowInfoProps = {
  action: AgentUiActionOf<'workflow_execute_card'>;
  workflowName: string;
};

export function WorkflowExecuteCardWorkflowInfo({
  action,
  workflowName,
}: WorkflowExecuteCardWorkflowInfoProps): ReactElement {
  const creditsRemaining = useAgentChatStore((s) => s.creditsRemaining);

  return (
    <>
      <div className="border border-border p-2.5">
        <span className="text-sm font-medium text-foreground">
          {workflowName}
        </span>
        {action.workflowDescription && (
          <p className="mt-0.5 text-xs text-muted-foreground">
            {action.workflowDescription}
          </p>
        )}
      </div>

      {action.description && (
        <p className="text-xs text-muted-foreground">{action.description}</p>
      )}

      {action.creditEstimate != null && (
        <UsageCostNote
          credits={action.creditEstimate}
          remaining={creditsRemaining}
        />
      )}
    </>
  );
}
