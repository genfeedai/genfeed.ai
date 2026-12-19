'use client';

import {
  ButtonSize,
  ButtonVariant,
  ModelLifecycle,
} from '@genfeedai/contracts';
import {
  isGenerationChoiceType,
  resolveGenerationChoices,
} from '@genfeedai/contracts/constants';
import type { ModelChoiceDialogProps } from '@genfeedai/props/ui/model-selector/model-selector.props';
import ModelChoiceModelList from '@ui/dropdowns/model-selector/ModelChoiceModelList';
import {
  findModelByKey,
  formatModelCostLabel,
  getModelCreditLockReason,
} from '@ui/dropdowns/model-selector/model-selector.utils';
import { Button } from '@ui/primitives/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { useTranslations } from 'next-intl';

const AUTO_VALUE = 'auto';

/**
 * Asks what the result should be, never which model makes it: Genfeed keeps the
 * model behind each choice up to date. An exact model stays reachable for the
 * rare person who needs one.
 */
export default function ModelChoiceDialog({
  creditsAvailable,
  favoriteModelKeys,
  hasImageInput = false,
  isConversationScoped = false,
  isOpen,
  models,
  onChange,
  onFavoriteToggle,
  onOpenChange,
  onReset,
  selection,
  type,
}: ModelChoiceDialogProps) {
  const translate = useTranslations('ui.modelChoice');
  const choiceType = isGenerationChoiceType(type) ? type : undefined;
  const choices = choiceType
    ? resolveGenerationChoices(choiceType, models, { hasImageInput })
    : [];
  const selectedModel = findModelByKey(models, selection.modelKey);
  const isAuto = !selection.choiceId && !selection.modelKey;
  // Auto only routes between recommended, priced models.
  const isAutoAvailable =
    isAuto ||
    models.some(
      (model) =>
        model.lifecycle === ModelLifecycle.RECOMMENDED &&
        model.isFree !== true &&
        model.cost > 0 &&
        (!model.isDiscovered || model.reviewStatus === 'approved'),
    );

  function handleChoice(value: string): void {
    onChange({ choiceId: value === AUTO_VALUE ? '' : value, modelKey: '' });
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={isOpen}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>
            {choiceType
              ? translate(`title.${choiceType}`)
              : translate('title.other')}
          </DialogTitle>
          <DialogDescription>
            {translate('description')}
            {isConversationScoped ? ` ${translate('conversationScope')}` : null}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="-mx-1 flex flex-col gap-3 px-1 py-1">
          <OptionTileGroup
            ariaLabel={translate('groupAria')}
            columns={1}
            onValueChange={handleChoice}
            value={selection.choiceId || (isAuto ? AUTO_VALUE : undefined)}
          >
            {isAutoAvailable ? (
              <OptionTile
                description={translate('autoDescription')}
                title={translate('auto')}
                value={AUTO_VALUE}
              />
            ) : null}
            {choiceType
              ? choices.map(({ id, model }) => {
                  const lockReason = getModelCreditLockReason(
                    model.cost,
                    creditsAvailable,
                  );
                  return (
                    <OptionTile
                      description={
                        <>
                          <span className="block">
                            {translate(`choices.${choiceType}.${id}`)}
                          </span>
                          <span className="block truncate">
                            {lockReason ??
                              translate('now', { model: model.label })}
                          </span>
                        </>
                      }
                      isUnavailable={Boolean(lockReason)}
                      key={id}
                      title={translate(`names.${id}`)}
                      trailing={
                        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                          {formatModelCostLabel(model)}
                        </span>
                      }
                      value={id}
                    />
                  );
                })
              : null}
          </OptionTileGroup>

          <Collapsible
            defaultOpen={Boolean(selection.modelKey) || choices.length === 0}
          >
            <CollapsibleTrigger className="py-2 text-xs text-muted-foreground hover:text-foreground hover:no-underline">
              <span className="truncate">
                {selectedModel
                  ? translate('specificModelSelected', {
                      model: selectedModel.label,
                    })
                  : translate('specificModel')}
              </span>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <div className="flex flex-col gap-2">
                {choices.length > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    {translate('specificModelHint')}
                  </p>
                ) : null}
                <ModelChoiceModelList
                  creditsAvailable={creditsAvailable}
                  favoriteModelKeys={favoriteModelKeys}
                  models={models}
                  onFavoriteToggle={onFavoriteToggle}
                  onSelect={(modelKey) => onChange({ choiceId: '', modelKey })}
                  selectedModelKey={selectedModel?.key ?? ''}
                />
              </div>
            </CollapsibleContent>
          </Collapsible>
        </DialogBody>
        <DialogFooter>
          {onReset ? (
            <Button
              className="sm:mr-auto"
              onClick={onReset}
              size={ButtonSize.SM}
              variant={ButtonVariant.GHOST}
              withWrapper={false}
            >
              {translate('reset')}
            </Button>
          ) : null}
          <Button
            onClick={() => onOpenChange(false)}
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
