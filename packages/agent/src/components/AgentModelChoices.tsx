'use client';

import {
  type AgentChoiceModels,
  useAgentChoiceModels,
} from '@genfeedai/agent/hooks/use-agent-choice-models';
import {
  AUTO_SELECTION,
  useAgentModelChoiceLabel,
} from '@genfeedai/agent/hooks/use-agent-model-choice-label';
import type { AgentModelChoices as AgentModelChoicesState } from '@genfeedai/agent/hooks/use-agent-model-choices';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  GENERATION_CHOICE_TYPES,
  type GenerationChoiceType,
  type ModelChoiceSelection,
} from '@genfeedai/contracts/constants/generation-choices.constant';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { PROMPT_BAR_CHIP_CLASS } from '@ui/constants/shell-chrome.constant';
import { Button } from '@ui/primitives/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@ui/primitives/dropdown-menu';
import {
  ChevronsUpDown,
  Film,
  Image,
  type LucideIcon,
  MessageSquare,
  Mic,
  Newspaper,
  PenLine,
  Sparkles,
  UserRound,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { type ReactElement, useState } from 'react';

const AgentModelChoicesDialog = dynamic(
  () => import('@genfeedai/agent/components/AgentModelChoicesDialog'),
  { ssr: false },
);

const TYPE_ICONS: Record<GenerationChoiceType, LucideIcon> = {
  article: Newspaper,
  avatar: UserRound,
  conversation: MessageSquare,
  image: Image,
  post: PenLine,
  video: Film,
  voice: Mic,
};

interface AgentModelChoicesProps
  extends Pick<AgentModelChoicesState, 'modelChoices' | 'onModelChoiceChange'> {
  apiService: AgentApiService;
  creditsAvailable: number | null;
}

interface ChoiceMenuItemProps {
  choiceModels: AgentChoiceModels;
  onSelect: () => void;
  selection: ModelChoiceSelection;
  type: GenerationChoiceType;
}

function ChoiceMenuItem({
  choiceModels,
  onSelect,
  selection,
  type,
}: ChoiceMenuItemProps): ReactElement {
  const translate = useTranslations('ui.modelChoice');
  const { isAuto, label } = useAgentModelChoiceLabel({
    choiceModels,
    selection,
    type,
  });
  const Icon = TYPE_ICONS[type];

  return (
    <DropdownMenuItem onSelect={onSelect}>
      <Icon className="size-4 shrink-0 text-muted-foreground" />
      <span className="shrink-0">{translate(`types.${type}`)}</span>
      <span
        className={cn(
          'ml-auto min-w-0 truncate pl-3',
          isAuto ? 'text-muted-foreground' : 'font-medium text-foreground',
        )}
      >
        {label}
      </span>
    </DropdownMenuItem>
  );
}

/**
 * The composer shows what this conversation makes things with; changing a row
 * happens in the modal, where each result is explained and priced.
 */
export function AgentModelChoices({
  apiService,
  creditsAvailable,
  modelChoices,
  onModelChoiceChange,
}: AgentModelChoicesProps): ReactElement {
  const translate = useTranslations('ui.modelChoice');
  const { getModels, load } = useAgentChoiceModels({ apiService });
  const [openType, setOpenType] = useState<GenerationChoiceType | null>(null);
  const setCount = Object.keys(modelChoices).length;
  const summary =
    setCount > 0
      ? translate('summaryCount', { count: setCount })
      : translate('auto');

  function openDialog(type: GenerationChoiceType): void {
    load(type);
    setOpenType(type);
  }

  function handleMenuOpenChange(isOpen: boolean): void {
    if (!isOpen) {
      return;
    }
    // Only an exact model needs its list to be named here.
    for (const type of GENERATION_CHOICE_TYPES) {
      if (modelChoices[type]?.modelKey) {
        load(type);
      }
    }
  }

  return (
    <>
      <DropdownMenu onOpenChange={handleMenuOpenChange}>
        <DropdownMenuTrigger asChild>
          <Button
            ariaLabel={`${translate('openChoices')}: ${summary}`}
            className={PROMPT_BAR_CHIP_CLASS}
            size={ButtonSize.SM}
            textTransform="none"
            tooltip={translate('openChoices')}
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            <Sparkles className="size-3.5" />
            <span className="min-w-0 truncate">{summary}</span>
            <ChevronsUpDown className="size-3.5 text-muted-foreground" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="start"
          className="w-75"
          side="top"
          sideOffset={8}
        >
          {GENERATION_CHOICE_TYPES.map((type) => (
            <ChoiceMenuItem
              choiceModels={getModels(type)}
              key={type}
              onSelect={() => openDialog(type)}
              selection={modelChoices[type] ?? AUTO_SELECTION}
              type={type}
            />
          ))}
          <DropdownMenuSeparator />
          <DropdownMenuItem
            onSelect={() => openDialog(GENERATION_CHOICE_TYPES[0])}
          >
            {translate('changeChoices')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {openType ? (
        <AgentModelChoicesDialog
          creditsAvailable={creditsAvailable}
          getModels={getModels}
          modelChoices={modelChoices}
          onClose={() => setOpenType(null)}
          onModelChoiceChange={onModelChoiceChange}
          onRetry={load}
          onTypeChange={openDialog}
          type={openType}
        />
      ) : null}
    </>
  );
}
