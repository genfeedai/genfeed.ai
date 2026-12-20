'use client';

import { AgentDesktopToolsButton } from '@genfeedai/agent/components/AgentDesktopToolsButton';
import { AgentRemoteCompanionButton } from '@genfeedai/agent/components/AgentRemoteCompanionButton';
import { AgentRuntimeSelector } from '@genfeedai/agent/components/AgentRuntimeSelector';
import { AgentStudioSpecialistSelect } from '@genfeedai/agent/components/AgentStudioSpecialistSelect';
import { AgentStudioThreadControls } from '@genfeedai/agent/components/AgentStudioThreadControls';
import { AgentWorkspaceFolderControl } from '@genfeedai/agent/components/AgentWorkspaceFolderControl';
import type { AgentRuntimeSelection } from '@genfeedai/agent/hooks/use-agent-runtime-selection';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { useIsChoosingModels } from '@genfeedai/contexts/user/use-is-choosing-models/use-is-choosing-models';
import { Badge } from '@ui/primitives/badge';
import { InlineMessage } from '@ui/primitives/inline-message';
import {
  OptionSelect,
  type OptionSelectOption,
} from '@ui/primitives/option-select';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo } from 'react';

interface AgentDesktopRuntimeBarProps {
  selection: AgentRuntimeSelection;
}

/**
 * Shared runtime picker for Desktop, with the local CLI's own model & config
 * controls (e.g. thinking level / mode) and actionable CLI readiness warnings.
 */
export function AgentDesktopRuntimeBar({
  selection,
}: AgentDesktopRuntimeBarProps): ReactElement {
  const translate = useTranslations('agent.desktopRuntimeBar');
  const isChoosingModels = useIsChoosingModels();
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

  const modelOptions = useMemo<OptionSelectOption[]>(() => {
    if (!capabilities) {
      return [];
    }
    return [
      { label: translate('defaultModel'), value: '' },
      ...capabilities.models.map((model) => ({
        isLiteral: true,
        label: model.label,
        value: model.id,
      })),
    ];
  }, [capabilities, translate]);

  const supportsWorkspaceFolder =
    capabilities?.features?.supportsWorkspaceFolder;

  return (
    <div
      className="flex min-w-0 flex-col items-start gap-1"
      data-testid="agent-desktop-runtime-bar"
    >
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-1.5">
        <AgentRuntimeSelector
          environmentLabel={catalog.environmentLabel}
          localToolSummary={catalog.localToolSummary}
          options={catalog.options}
          providerSummary={catalog.providerSummary}
          selectedRuntime={selectedRuntime}
          onRuntimeChange={onRuntimeChange}
        />

        {supportsWorkspaceFolder ? <AgentWorkspaceFolderControl /> : null}
        {supportsWorkspaceFolder ? <AgentDesktopToolsButton /> : null}
        <AgentRemoteCompanionButton />

        {selectedRuntime.category === 'local' ? (
          <AgentStudioSpecialistSelect />
        ) : null}

        <AgentStudioThreadControls
          supportsFork={capabilities?.features?.supportsFork ?? false}
        />

        {isChoosingModels && hasLiveModels && capabilities ? (
          <OptionSelect
            ariaLabel={translate('localModelAria')}
            className="h-7 max-w-[170px] text-xs"
            onValueChange={(value) =>
              onRuntimeChange({
                ...selectedRuntime,
                requestedModel: value,
              })
            }
            options={modelOptions}
            placeholder={translate('defaultModel')}
            testId="acp-live-model-select"
            value={currentModel}
          />
        ) : null}

        {liveConfigOptions.map((option) => (
          <OptionSelect
            ariaLabel={option.label}
            className="h-7 max-w-[140px] text-xs"
            key={option.id}
            onValueChange={(value) =>
              setAcpConfigValue(selectedRuntime.key, option.id, value)
            }
            options={option.options.map((choice) => ({
              label: `${option.label}: ${choice.label}`,
              value: choice.value,
            }))}
            testId={`acp-config-select-${option.id}`}
            value={
              acpConfigValues[selectedRuntime.key]?.[option.id] ??
              option.currentValue ??
              ''
            }
          />
        ))}

        {selectedRuntime.category === 'local' ? (
          <Badge
            casing="normal"
            data-testid="acp-zero-credits-badge"
            shape="pill"
            size="sm"
            variant="success"
          >
            {translate('zeroCredits')}
          </Badge>
        ) : null}
      </div>
      {runtimeNotice ? (
        <InlineMessage
          size="xs"
          tone="warning"
          className="min-w-0"
          data-testid="agent-desktop-runtime-notice"
        >
          {runtimeNotice}
        </InlineMessage>
      ) : null}
    </div>
  );
}
