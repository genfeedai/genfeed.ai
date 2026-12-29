'use client';

import { AgentLocalRuntimeOptions } from '@genfeedai/agent/components/AgentLocalRuntimeOptions';
import { AgentRuntimeLogo } from '@genfeedai/agent/components/AgentRuntimeLogo';
import { useAgentChoiceModels } from '@genfeedai/agent/hooks/use-agent-choice-models';
import type { AgentModelChoices } from '@genfeedai/agent/hooks/use-agent-model-choices';
import type { AgentRuntimeSelection } from '@genfeedai/agent/hooks/use-agent-runtime-selection';
import type { AgentRuntimeOption } from '@genfeedai/agent/models/agent-runtime.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  GENERATION_CHOICE_TYPES,
  type GenerationChoiceType,
} from '@genfeedai/contracts/constants/generation-choices.constant';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { PROMPT_BAR_CHIP_CLASS } from '@ui/constants/shell-chrome.constant';
import { Button } from '@ui/primitives/button';
import {
  Popover,
  PopoverAnchor,
  PopoverPanelContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { Skeleton } from '@ui/primitives/skeleton';
import { ChevronsUpDown } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { type ReactElement, useRef, useState } from 'react';

const AgentResultChoices = dynamic(
  () => import('@genfeedai/agent/components/AgentResultChoices'),
  {
    loading: () => (
      <div className="flex flex-col gap-2 p-2">
        <Skeleton height={64} />
        <Skeleton height={64} />
        <Skeleton height={64} />
      </div>
    ),
    ssr: false,
  },
);

type PickerView = 'agent' | 'results';

interface AgentComposerPickerProps
  extends Pick<AgentModelChoices, 'modelChoices' | 'onModelChoiceChange'> {
  apiService: AgentApiService;
  creditsAvailable: number | null;
  /** The person chose to pick models; otherwise Genfeed picks them. */
  isChoosingModels: boolean;
  /** Desktop only: what can run the conversation. */
  runtimeSelection?: AgentRuntimeSelection;
}

interface RuntimeRailProps {
  onSelect: (runtime: AgentRuntimeOption) => void;
  options: AgentRuntimeOption[];
  selectedRuntime: AgentRuntimeOption;
}

function RuntimeRail({
  onSelect,
  options,
  selectedRuntime,
}: RuntimeRailProps): ReactElement {
  const translate = useTranslations('agent.composerPicker');

  return (
    <nav
      aria-label={translate('runtimes')}
      className="flex shrink-0 flex-col gap-1 overflow-y-auto border-r border-border p-1.5"
    >
      {/* Every hosted key runs on Genfeed, so they share one entry. */}
      {options
        .filter((option) => option.category !== 'hosted')
        .map((option) => {
          const isLocal = option.category === 'local';
          const isSelected = isLocal
            ? option.key === selectedRuntime.key
            : selectedRuntime.category !== 'local';
          const label = isLocal ? option.label : 'Genfeed';
          return (
            <Button
              aria-current={isSelected ? 'true' : undefined}
              ariaLabel={label}
              className="size-9"
              key={option.key || 'genfeed'}
              onClick={() => {
                if (!isSelected) {
                  onSelect(option);
                }
              }}
              size={ButtonSize.ICON}
              tooltip={label}
              tooltipPosition="left"
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              <AgentRuntimeLogo className="size-5" provider={option.provider} />
            </Button>
          );
        })}
    </nav>
  );
}

/**
 * The prompt bar's one setup control. On the web it holds what Genfeed makes
 * things with; in Desktop it also holds what runs the conversation, with that
 * CLI's own model, thinking level and permissions.
 */
export function AgentComposerPicker({
  apiService,
  creditsAvailable,
  isChoosingModels,
  modelChoices,
  onModelChoiceChange,
  runtimeSelection,
}: AgentComposerPickerProps): ReactElement {
  const translate = useTranslations('agent.composerPicker');
  const translateChoice = useTranslations('ui.modelChoice');
  const { getModels, load } = useAgentChoiceModels({ apiService });
  const [type, setType] = useState<GenerationChoiceType>(
    GENERATION_CHOICE_TYPES[0],
  );
  const [view, setView] = useState<PickerView>('agent');

  // Opens above the whole composer, level with the button, so it never covers
  // what is being typed.
  const triggerRef = useRef<HTMLButtonElement>(null);
  const anchorRef = useRef({
    getBoundingClientRect(): DOMRect {
      const trigger = triggerRef.current;
      const box = trigger?.getBoundingClientRect() ?? new DOMRect();
      const top =
        trigger?.closest('[data-prompt-bar-composer]')?.getBoundingClientRect()
          .top ?? box.top;
      return new DOMRect(box.left, top, box.width, box.bottom - top);
    },
  });

  const selectedRuntime = runtimeSelection?.selectedRuntime;
  const isLocal = selectedRuntime?.category === 'local';
  const isShowingResults = isChoosingModels && (!isLocal || view === 'results');
  const capabilities = runtimeSelection?.capabilities ?? null;
  const threadModel = useAgentChatStore((state) =>
    state.threads
      .find((thread) => thread.id === state.activeThreadId)
      ?.requestedModel?.trim(),
  );
  const chosenValues = useAgentChatStore((state) =>
    selectedRuntime ? state.acpConfigValues[selectedRuntime.key] : undefined,
  );
  const requestedModel = threadModel || selectedRuntime?.requestedModel || '';

  const modelId = requestedModel || capabilities?.defaultModelId;
  const localModelLabel =
    capabilities?.models.find((model) => model.id === modelId)?.label ??
    requestedModel;
  const thinking = capabilities?.configOptions.find(
    (option) => option.id === 'thought_level',
  );
  const thinkingValue = thinking
    ? (chosenValues?.[thinking.id] ?? thinking.currentValue)
    : undefined;
  const thinkingLabel = thinking?.options.find(
    (option) => option.value === thinkingValue,
  )?.label;

  const setCount = isChoosingModels ? Object.keys(modelChoices).length : 0;
  const label = isLocal
    ? localModelLabel || selectedRuntime.label
    : setCount > 0
      ? translateChoice('summaryCount', { count: setCount })
      : translateChoice('auto');
  const detail = isLocal ? thinkingLabel : undefined;
  const title = runtimeSelection
    ? translate('open')
    : translateChoice('openChoices');
  const summary = [
    runtimeSelection ? (isLocal ? selectedRuntime.label : 'Genfeed') : null,
    isLocal && !localModelLabel ? null : label,
    detail,
  ]
    .filter(Boolean)
    .join(', ');

  function showType(next: GenerationChoiceType): void {
    load(next);
    setType(next);
  }

  function handleOpenChange(isOpen: boolean): void {
    if (!isOpen || !isChoosingModels) {
      return;
    }
    // An exact model in another row needs its list to be named there.
    for (const item of GENERATION_CHOICE_TYPES) {
      if (item === type || modelChoices[item]?.modelKey) {
        load(item);
      }
    }
  }

  return (
    <Popover onOpenChange={handleOpenChange}>
      <PopoverAnchor virtualRef={anchorRef} />
      <PopoverTrigger asChild>
        <Button
          ariaLabel={`${title}: ${summary}`}
          // Always leaves room for `+`, the mic, Stop and Send on one row.
          className={cn(
            PROMPT_BAR_CHIP_CLASS,
            'min-w-0 max-w-[min(18rem,calc(100cqw-10rem))]',
          )}
          data-testid="agent-composer-picker"
          ref={triggerRef}
          size={ButtonSize.SM}
          textTransform="none"
          tooltip={title}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          <AgentRuntimeLogo provider={selectedRuntime?.provider} />
          <span className="min-w-0 truncate">{label}</span>
          {detail ? (
            <span className="shrink-0 font-normal text-muted-foreground @max-[26rem]/prompt-bar:hidden">
              {detail}
            </span>
          ) : null}
          <ChevronsUpDown className="size-3.5 shrink-0 text-muted-foreground" />
        </Button>
      </PopoverTrigger>
      <PopoverPanelContent
        align="end"
        aria-label={title}
        className="@container/composer-picker w-[min(35rem,calc(100vw-1rem))]"
        collisionPadding={8}
        side="top"
        sideOffset={8}
      >
        <div className="flex h-[min(24rem,var(--radix-popover-content-available-height))] min-h-0">
          {runtimeSelection && selectedRuntime ? (
            <RuntimeRail
              onSelect={(runtime) => {
                setView('agent');
                runtimeSelection.onRuntimeChange(runtime);
              }}
              options={runtimeSelection.catalog.options}
              selectedRuntime={selectedRuntime}
            />
          ) : null}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {isLocal && isChoosingModels ? (
              <div className="border-b border-border p-1.5">
                <SegmentedControl<PickerView>
                  ariaLabel={translate('sections')}
                  isFullWidth
                  onValueChange={setView}
                  options={[
                    { label: selectedRuntime.label, value: 'agent' },
                    { label: translate('results'), value: 'results' },
                  ]}
                  size="sm"
                  value={view}
                />
              </div>
            ) : null}
            {isShowingResults ? (
              <AgentResultChoices
                creditsAvailable={creditsAvailable}
                getModels={getModels}
                modelChoices={modelChoices}
                onModelChoiceChange={onModelChoiceChange}
                onTypeChange={showType}
                type={type}
              />
            ) : isLocal && runtimeSelection ? (
              // Keyed, so a search for one CLI's models ends with that CLI.
              <AgentLocalRuntimeOptions
                key={selectedRuntime.key}
                requestedModel={requestedModel}
                selection={runtimeSelection}
              />
            ) : (
              <p className="p-3 text-sm text-muted-foreground">
                {translate('genfeedNote')}
              </p>
            )}
          </div>
        </div>
      </PopoverPanelContent>
    </Popover>
  );
}
