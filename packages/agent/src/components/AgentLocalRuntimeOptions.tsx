'use client';

import { AgentDesktopToolsButton } from '@genfeedai/agent/components/AgentDesktopToolsButton';
import { AgentWorkspaceFolderControl } from '@genfeedai/agent/components/AgentWorkspaceFolderControl';
import type { AgentRuntimeSelection } from '@genfeedai/agent/hooks/use-agent-runtime-selection';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import type { IDesktopCliAgentConfigOption } from '@genfeedai/contracts/desktop';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@ui/primitives/command';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

/** What a CLI calls its permission setting: ask first, accept edits, plan. */
const PERMISSION_OPTION_ID = 'mode';

const CLI_DEFAULT_VALUE = 'cli-default';

interface ModelRowProps {
  description?: string;
  id: string;
  isSelected: boolean;
  label: string;
  onSelect: () => void;
}

function ModelRow({
  description,
  id,
  isSelected,
  label,
  onSelect,
}: ModelRowProps): ReactElement {
  return (
    <CommandItem
      aria-checked={isSelected}
      className="min-h-8 text-xs"
      keywords={[label]}
      onSelect={onSelect}
      value={id}
    >
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{label}</span>
        {description ? (
          <span className="truncate text-muted-foreground">{description}</span>
        ) : null}
      </span>
      <Check
        aria-hidden="true"
        className={cn('size-3.5 shrink-0', !isSelected && 'invisible')}
      />
    </CommandItem>
  );
}

interface AgentLocalRuntimeOptionsProps {
  requestedModel: string;
  selection: AgentRuntimeSelection;
}

/**
 * What the selected CLI on this computer lets the person set: its own models,
 * how long it thinks, and what it may do without asking.
 */
export function AgentLocalRuntimeOptions({
  requestedModel,
  selection,
}: AgentLocalRuntimeOptionsProps): ReactElement {
  const translate = useTranslations('agent.composerPicker');
  const { capabilities, onRuntimeChange, selectedRuntime } = selection;
  const chosenValues = useAgentChatStore(
    (state) => state.acpConfigValues[selectedRuntime.key],
  );
  const setAcpConfigValue = useAgentChatStore(
    (state) => state.setAcpConfigValue,
  );
  const models = capabilities?.models ?? [];
  const configOptions = capabilities?.configOptions ?? [];
  const permission = configOptions.find(
    (option) => option.id === PERMISSION_OPTION_ID,
  );
  const sideOptions = configOptions.filter((option) => option !== permission);
  const defaultModel = models.find(
    (model) => model.id === capabilities?.defaultModelId,
  );

  const readValue = (option: IDesktopCliAgentConfigOption) =>
    chosenValues?.[option.id] ?? option.currentValue;
  const pickModel = (model: string) =>
    onRuntimeChange({ ...selectedRuntime, requestedModel: model });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className={cn(
          'grid min-h-0 flex-1',
          sideOptions.length > 0
            ? 'grid-cols-[minmax(0,1fr)_6.5rem] @min-[30rem]/composer-picker:grid-cols-[minmax(0,1fr)_9.5rem]'
            : 'grid-cols-1',
        )}
      >
        <Command className="min-h-0 rounded-none bg-transparent">
          <CommandInput
            aria-label={translate('searchModels', {
              runtime: selectedRuntime.label,
            })}
            className="h-9 text-xs"
            placeholder={translate('searchModels', {
              runtime: selectedRuntime.label,
            })}
          />
          <CommandList
            aria-label={translate('models')}
            className="max-h-none min-h-0 flex-1"
          >
            <CommandEmpty>{translate('noModels')}</CommandEmpty>
            <CommandGroup>
              <ModelRow
                description={defaultModel?.label}
                id={CLI_DEFAULT_VALUE}
                isSelected={!requestedModel}
                label={translate('defaultModel')}
                onSelect={() => pickModel('')}
              />
              {models.map((model) => (
                <ModelRow
                  id={model.id}
                  isSelected={model.id === requestedModel}
                  key={model.id}
                  label={model.label}
                  onSelect={() => pickModel(model.id)}
                />
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
        {sideOptions.length > 0 ? (
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto border-l border-border p-2">
            {sideOptions.map((option) => (
              <div className="flex flex-col gap-1.5" key={option.id}>
                <p className="px-1 text-xs text-muted-foreground">
                  {option.label}
                </p>
                <OptionTileGroup
                  ariaLabel={option.label}
                  columns={1}
                  onValueChange={(value) =>
                    setAcpConfigValue(selectedRuntime.key, option.id, value)
                  }
                  value={readValue(option)}
                >
                  {option.options.map((choice) => (
                    <OptionTile
                      key={choice.value}
                      size="sm"
                      title={choice.label}
                      value={choice.value}
                    />
                  ))}
                </OptionTileGroup>
              </div>
            ))}
          </div>
        ) : null}
      </div>
      {capabilities?.features?.supportsWorkspaceFolder ? (
        <div className="flex min-h-10 flex-wrap items-center gap-1 border-t border-border px-1.5 py-1">
          <AgentWorkspaceFolderControl />
          <AgentDesktopToolsButton />
        </div>
      ) : null}
      <div className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-border px-3 py-1.5">
        <p className="min-w-0 text-xs text-muted-foreground">
          {translate('planNote', { runtime: selectedRuntime.label })}
        </p>
        {permission ? (
          <SegmentedControl
            ariaLabel={permission.label}
            onValueChange={(value) =>
              setAcpConfigValue(selectedRuntime.key, permission.id, value)
            }
            options={permission.options}
            size="sm"
            value={readValue(permission)}
          />
        ) : null}
      </div>
    </div>
  );
}
