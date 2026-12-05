'use client';

import { AgentRuntimeSelector } from '@genfeedai/agent/components/AgentRuntimeSelector';
import type { AgentRuntimeSelection } from '@genfeedai/agent/hooks/use-agent-runtime-selection';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import type { ReactElement } from 'react';

interface AgentDesktopRuntimeBarProps {
  selection: AgentRuntimeSelection;
}

/**
 * Shared runtime picker for Desktop, with live ACP model & config controls
 * (e.g. thinking level / mode) and actionable CLI readiness warnings.
 */
export function AgentDesktopRuntimeBar({
  selection,
}: AgentDesktopRuntimeBarProps): ReactElement {
  const {
    capabilities,
    catalog,
    onRuntimeChange,
    runtimeNotice,
    selectedRuntime,
  } = selection;
  const acpConfigValues = useAgentChatStore((s) => s.acpConfigValues);
  const setAcpConfigValue = useAgentChatStore((s) => s.setAcpConfigValue);
  const activeThreadId = useAgentChatStore((s) => s.activeThreadId);
  const threads = useAgentChatStore((s) => s.threads);
  const activeThread = threads.find((t) => t.id === activeThreadId) ?? null;
  const currentModel =
    activeThread?.requestedModel?.trim() ||
    selectedRuntime.requestedModel ||
    capabilities?.defaultModelId ||
    '';

  const hasLiveModels = (capabilities?.models.length ?? 0) > 0;
  const liveConfigOptions = capabilities?.configOptions ?? [];

  return (
    <div
      className="flex min-w-0 flex-col items-start gap-1"
      data-testid="agent-desktop-runtime-bar"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <AgentRuntimeSelector
          environmentLabel={catalog.environmentLabel}
          localToolSummary={catalog.localToolSummary}
          options={catalog.options}
          providerSummary={catalog.providerSummary}
          selectedRuntime={selectedRuntime}
          onRuntimeChange={onRuntimeChange}
        />

        {hasLiveModels && capabilities ? (
          <select
            aria-label="Local model"
            className="h-7 max-w-[170px] truncate rounded-md border border-border bg-secondary/70 px-2 text-xs text-foreground outline-none focus:border-primary"
            data-testid="acp-live-model-select"
            onChange={(event) =>
              onRuntimeChange({
                ...selectedRuntime,
                requestedModel: event.target.value,
              })
            }
            value={currentModel}
          >
            <option value="">Default model</option>
            {capabilities.models.map((model) => (
              <option key={model.id} value={model.id}>
                {model.label}
              </option>
            ))}
          </select>
        ) : null}

        {liveConfigOptions.map((option) => (
          <select
            aria-label={option.label}
            className="h-7 max-w-[140px] truncate rounded-md border border-border bg-secondary/70 px-2 text-xs text-foreground outline-none focus:border-primary"
            data-testid={`acp-config-select-${option.id}`}
            key={option.id}
            onChange={(event) =>
              setAcpConfigValue(option.id, event.target.value)
            }
            value={acpConfigValues[option.id] ?? option.currentValue ?? ''}
          >
            {option.options.map((choice) => (
              <option key={choice.value} value={choice.value}>
                {option.label}: {choice.label}
              </option>
            ))}
          </select>
        ))}

        {selectedRuntime.category === 'local' ? (
          <span
            className="rounded-full border border-success/40 bg-success/10 px-2 py-0.5 text-[10px] font-medium text-success"
            data-testid="acp-zero-credits-badge"
          >
            $0 credits
          </span>
        ) : null}
      </div>

      {runtimeNotice ? (
        <p
          className="min-w-0 text-2xs text-warning"
          data-testid="agent-desktop-runtime-notice"
        >
          {runtimeNotice}
        </p>
      ) : null}
    </div>
  );
}
