'use client';

import type { AgentChoiceModels } from '@genfeedai/agent/hooks/use-agent-choice-models';
import { useAgentDefaultChoice } from '@genfeedai/agent/hooks/use-agent-default-choice';
import {
  AUTO_SELECTION,
  useAgentModelChoiceLabel,
} from '@genfeedai/agent/hooks/use-agent-model-choice-label';
import type { AgentModelChoices } from '@genfeedai/agent/hooks/use-agent-model-choices';
import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  GENERATION_CHOICE_TYPES,
  type GenerationChoiceType,
  isWritingChoiceType,
  type ModelChoiceSelection,
} from '@genfeedai/contracts/constants/generation-choices.constant';
import ModelChoiceOptions from '@ui/dropdowns/model-selector/ModelChoiceOptions';
import { useModelFavorites } from '@ui/dropdowns/model-selector/useModelFavorites';
import { Alert, AlertActions } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Skeleton } from '@ui/primitives/skeleton';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

export interface AgentResultChoicesProps
  extends Pick<AgentModelChoices, 'modelChoices' | 'onModelChoiceChange'> {
  creditsAvailable: number | null;
  getModels: (type: GenerationChoiceType) => AgentChoiceModels;
  /** Reads a type's models: when it is opened, and again after a failure. */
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
  const { isAuto, label } = useAgentModelChoiceLabel({
    choiceModels,
    selection,
    type,
  });

  return (
    <Button
      aria-current={isActive ? 'true' : undefined}
      className="h-auto min-h-8 w-full shrink-0 justify-start text-left"
      onClick={onSelect}
      size={ButtonSize.SM}
      textTransform="none"
      variant={ButtonVariant.GHOST}
      withWrapper={false}
    >
      <span className="flex min-w-0 flex-col py-1">
        <span className="block max-w-full truncate leading-4">
          {translate(`types.${type}`)}
        </span>
        {isAuto ? null : (
          <span className="block max-w-full truncate text-xs font-normal leading-4 text-muted-foreground">
            {label}
          </span>
        )}
      </span>
    </Button>
  );
}

interface DefaultChoiceProps {
  choiceModels: AgentChoiceModels;
  selection: ModelChoiceSelection;
  type: GenerationChoiceType;
}

/** How far the pick reaches: this conversation, or every new one. */
function DefaultChoice({
  choiceModels,
  selection,
  type,
}: DefaultChoiceProps): ReactElement {
  const translate = useTranslations('ui.modelChoice');
  const { canSave, hasError, isDefault, isSaving, onRemove, onSave, saved } =
    useAgentDefaultChoice(type, selection);
  const pick = useAgentModelChoiceLabel({ choiceModels, selection, type });
  const savedPick = useAgentModelChoiceLabel({
    choiceModels,
    selection: saved,
    type,
  });
  const isWriting = isWritingChoiceType(type);
  const isOnDefault = isDefault || (pick.isAuto && !savedPick.isAuto);

  const getStatus = (): string => {
    if (isDefault) {
      return translate(isWriting ? 'isDefaultWriting' : 'isDefault');
    }
    return isOnDefault
      ? translate('autoUsesDefault', { choice: savedPick.label })
      : translate('conversationScope');
  };

  return (
    <div className="flex min-h-11 min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border py-1.5 pl-3 pr-1.5">
      {hasError ? (
        <InlineMessage className="min-w-0" size="xs" tone="error">
          {translate('defaultFailed')}
        </InlineMessage>
      ) : (
        <p className="min-w-0 text-xs text-muted-foreground">{getStatus()}</p>
      )}
      {isOnDefault || canSave ? (
        <Button
          isDisabled={isSaving}
          onClick={isOnDefault ? onRemove : onSave}
          size={ButtonSize.SM}
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          {isOnDefault
            ? translate('removeDefault')
            : translate(isWriting ? 'makeDefaultWriting' : 'makeDefault')}
        </Button>
      ) : null}
    </div>
  );
}

/**
 * What this conversation makes everything with. Each type asks for a result;
 * the model behind it is Genfeed's to keep current.
 */
export default function AgentResultChoices({
  creditsAvailable,
  getModels,
  modelChoices,
  onModelChoiceChange,
  onTypeChange,
  type,
}: AgentResultChoicesProps): ReactElement {
  const translate = useTranslations('ui.modelChoice');
  const { favoriteModelKeys, onFavoriteToggle } = useModelFavorites();
  const choiceModels = getModels(type);
  const selection = modelChoices[type] ?? AUTO_SELECTION;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="grid min-h-0 flex-1 grid-cols-[7rem_minmax(0,1fr)] @min-[30rem]/composer-picker:grid-cols-[9rem_minmax(0,1fr)]">
        <nav
          aria-label={translate('typesAria')}
          className="flex min-h-0 flex-col gap-0.5 overflow-y-auto border-r border-border p-1.5"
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
        <div className="flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto p-2">
          {choiceModels.hasError ? (
            <Alert size="sm" variant="destructive">
              {translate('loadFailed')}
              <AlertActions>
                <Button
                  onClick={() => onTypeChange(type)}
                  size={ButtonSize.SM}
                  variant={ButtonVariant.GHOST}
                  withWrapper={false}
                >
                  {translate('retry')}
                </Button>
              </AlertActions>
            </Alert>
          ) : choiceModels.isLoading ? (
            <>
              <Skeleton height={64} />
              <Skeleton height={64} />
              <Skeleton height={64} />
            </>
          ) : (
            // Keyed, so the exact models close again on the next type.
            <ModelChoiceOptions
              creditsAvailable={creditsAvailable}
              favoriteModelKeys={favoriteModelKeys}
              isAutoAvailable
              key={type}
              models={choiceModels.models}
              onChange={(next) => onModelChoiceChange(type, next)}
              onFavoriteToggle={onFavoriteToggle}
              selection={selection}
              type={type}
            />
          )}
        </div>
      </div>
      <DefaultChoice
        choiceModels={choiceModels}
        selection={selection}
        type={type}
      />
    </div>
  );
}
