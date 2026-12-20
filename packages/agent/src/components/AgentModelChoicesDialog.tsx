'use client';

import type { AgentChoiceModels } from '@genfeedai/agent/hooks/use-agent-choice-models';
import {
  AUTO_SELECTION,
  useAgentModelChoiceLabel,
} from '@genfeedai/agent/hooks/use-agent-model-choice-label';
import type { AgentModelChoices } from '@genfeedai/agent/hooks/use-agent-model-choices';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  GENERATION_CHOICE_TYPES,
  type GenerationChoiceType,
  type ModelChoiceSelection,
} from '@genfeedai/contracts/constants/generation-choices.constant';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import ModelChoiceOptions from '@ui/dropdowns/model-selector/ModelChoiceOptions';
import { useModelFavorites } from '@ui/dropdowns/model-selector/useModelFavorites';
import { Alert, AlertActions } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { Skeleton } from '@ui/primitives/skeleton';
import { X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

export interface AgentModelChoicesDialogProps
  extends Pick<AgentModelChoices, 'modelChoices' | 'onModelChoiceChange'> {
  creditsAvailable: number | null;
  getModels: (type: GenerationChoiceType) => AgentChoiceModels;
  onClose: () => void;
  onRetry: (type: GenerationChoiceType) => void;
  onTypeChange: (type: GenerationChoiceType) => void;
  type: GenerationChoiceType;
}

interface TypeRowProps {
  choiceModels: AgentChoiceModels;
  isActive: boolean;
  onSelect: () => void;
  selection: ModelChoiceSelection;
  type: GenerationChoiceType;
}

function TypeRow({
  choiceModels,
  isActive,
  onSelect,
  selection,
  type,
}: TypeRowProps): ReactElement {
  const translate = useTranslations('ui.modelChoice');
  const { label } = useAgentModelChoiceLabel({ choiceModels, selection, type });

  return (
    <Button
      aria-current={isActive ? 'true' : undefined}
      className={cn(
        'h-8 shrink-0 flex-col items-start justify-center gap-0 px-2 text-left md:h-11 md:w-full',
        isActive && 'bg-hover',
      )}
      onClick={onSelect}
      size={ButtonSize.SM}
      textTransform="none"
      variant={ButtonVariant.GHOST}
      withWrapper={false}
    >
      <span className="block max-w-full truncate text-sm leading-4 text-foreground">
        {translate(`types.${type}`)}
      </span>
      <span className="hidden max-w-full truncate text-xs font-normal leading-4 text-muted-foreground md:block">
        {label}
      </span>
    </Button>
  );
}

/**
 * One place for what this conversation makes everything with. Each type asks
 * for a result; the model behind it is Genfeed's to keep current.
 */
export default function AgentModelChoicesDialog({
  creditsAvailable,
  getModels,
  modelChoices,
  onClose,
  onModelChoiceChange,
  onRetry,
  onTypeChange,
  type,
}: AgentModelChoicesDialogProps): ReactElement {
  const translate = useTranslations('ui.modelChoice');
  const iconTranslate = useTranslations('ui.iconLabels');
  const { favoriteModelKeys, onFavoriteToggle } = useModelFavorites();
  const { hasError, isLoading, models } = getModels(type);

  return (
    <Dialog
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          onClose();
        }
      }}
      open
    >
      <DialogContent
        className="grid h-[min(35rem,88dvh)] grid-rows-[auto_auto_minmax(0,1fr)_auto] gap-0 overflow-hidden bg-muted p-0 md:grid-cols-[11.5rem_minmax(0,1fr)] md:grid-rows-[auto_minmax(0,1fr)_auto]"
        showCloseButton={false}
        size="lg"
      >
        <DialogHeader className="h-12 flex-row items-center gap-3 border-b border-border pl-4 pr-2 md:col-span-2">
          <DialogTitle className="min-w-0 truncate">
            {translate('title.all')}
          </DialogTitle>
          <DialogClose asChild>
            <Button
              ariaLabel={iconTranslate('close')}
              className="ml-auto size-8 shrink-0"
              icon={<X className="size-4" />}
              size={ButtonSize.ICON}
              type="button"
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            />
          </DialogClose>
        </DialogHeader>
        <nav
          aria-label={translate('typesAria')}
          className="flex min-h-0 min-w-0 gap-1 overflow-x-auto border-b border-border bg-gray-alpha-100 p-2 md:flex-col md:overflow-y-auto md:border-b-0 md:border-r"
        >
          {GENERATION_CHOICE_TYPES.map((item) => (
            <TypeRow
              choiceModels={getModels(item)}
              isActive={item === type}
              key={item}
              onSelect={() => onTypeChange(item)}
              selection={modelChoices[item] ?? AUTO_SELECTION}
              type={item}
            />
          ))}
        </nav>
        <DialogBody className="flex min-w-0 flex-col gap-3 p-4">
          <DialogDescription>{translate('description')}</DialogDescription>
          {hasError ? (
            <Alert size="sm" variant="destructive">
              {translate('loadFailed')}
              <AlertActions>
                <Button
                  onClick={() => onRetry(type)}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                >
                  {translate('retry')}
                </Button>
              </AlertActions>
            </Alert>
          ) : isLoading ? (
            <div className="flex flex-col gap-2">
              <Skeleton height={64} />
              <Skeleton height={64} />
              <Skeleton height={64} />
            </div>
          ) : (
            // Keyed, so the exact models close again on the next type.
            <ModelChoiceOptions
              creditsAvailable={creditsAvailable}
              favoriteModelKeys={favoriteModelKeys}
              isAutoAvailable
              key={type}
              models={models}
              onChange={(selection) => onModelChoiceChange(type, selection)}
              onFavoriteToggle={onFavoriteToggle}
              selection={modelChoices[type] ?? AUTO_SELECTION}
              type={type}
            />
          )}
        </DialogBody>
        <DialogFooter className="flex-row items-center justify-between gap-3 border-t border-border p-3 pl-4 sm:justify-between md:col-span-2">
          <p className="min-w-0 text-xs text-muted-foreground">
            {translate('conversationScope')}
          </p>
          <Button
            onClick={onClose}
            size={ButtonSize.SM}
            variant={ButtonVariant.DEFAULT}
            withWrapper={false}
          >
            {translate('done')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
