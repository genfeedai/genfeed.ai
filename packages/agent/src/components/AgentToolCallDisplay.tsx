import { ToolCallDetailPanel } from '@genfeedai/agent/components/ToolCallDetailPanel';
import type { AgentToolCall } from '@genfeedai/agent/models/agent-chat.model';
import { formatDuration } from '@genfeedai/agent/utils/format-duration';
import { ButtonVariant, ComponentSize } from '@genfeedai/contracts';
import { formatCreditCost } from '@genfeedai/contracts/constants';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import Spinner from '@ui/primitives/spinner';
import { type ReactElement, useState } from 'react';
import { getAgentToolLabel } from './agent-tool-call-display.helpers';

interface AgentToolCallDisplayProps {
  toolCall: AgentToolCall & {
    creditsUsed?: number;
    durationMs?: number;
  };
}

export function AgentToolCallDisplay({
  toolCall,
}: AgentToolCallDisplayProps): ReactElement {
  const [isExpanded, setIsExpanded] = useState(false);
  const label = getAgentToolLabel(toolCall.name);
  const isCompleted = toolCall.status === 'completed';
  const isFailed = toolCall.status === 'failed';

  return (
    <div className="my-1.5 border border-border bg-muted/50 text-xs">
      <Button
        variant={ButtonVariant.UNSTYLED}
        withWrapper={false}
        onClick={() => setIsExpanded(!isExpanded)}
        className="flex w-full items-center gap-2 px-2.5 py-1.5 text-left"
      >
        <span className="shrink-0">
          {isCompleted && (
            <svg
              aria-hidden="true"
              focusable="false"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="text-success"
            >
              <polyline points="20 6 9 17 4 12" />
            </svg>
          )}
          {isFailed && (
            <svg
              aria-hidden="true"
              focusable="false"
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="text-destructive"
            >
              <circle cx="12" cy="12" r="10" />
              <line x1="15" y1="9" x2="9" y2="15" />
              <line x1="9" y1="9" x2="15" y2="15" />
            </svg>
          )}
          {!isCompleted && !isFailed && (
            <Spinner size={ComponentSize.SM} tone="primary" />
          )}
        </span>

        <span className="font-medium text-foreground">{label}</span>

        <InlineMessage
          as="span"
          role="none"
          size="xs"
          tone={isCompleted ? 'success' : isFailed ? 'error' : 'muted'}
        >
          {isCompleted ? 'Completed' : isFailed ? 'Failed' : 'Running'}
        </InlineMessage>

        {toolCall.creditsUsed != null && toolCall.creditsUsed > 0 && (
          <span className="text-muted-foreground">
            {formatCreditCost(toolCall.creditsUsed, { unit: 'cr' })}
          </span>
        )}

        {toolCall.durationMs != null && (
          <span className="text-muted-foreground">
            {formatDuration(toolCall.durationMs)}
          </span>
        )}

        <svg
          aria-hidden="true"
          focusable="false"
          width="12"
          height="12"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          className={`ml-auto shrink-0 text-muted-foreground transition-transform ${isExpanded ? 'rotate-180' : ''}`}
        >
          <polyline points="6 9 12 15 18 9" />
        </svg>
      </Button>

      {/* Expanded details */}
      {isExpanded && (
        <ToolCallDetailPanel
          error={toolCall.error}
          parameters={
            Object.keys(toolCall.arguments).length > 0
              ? toolCall.arguments
              : undefined
          }
          resultSummary={toolCall.resultSummary}
        />
      )}
    </div>
  );
}
