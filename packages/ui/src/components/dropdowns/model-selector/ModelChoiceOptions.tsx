'use client';

import { isGenerationChoiceType } from '@genfeedai/contracts/constants';
import type { ModelChoiceOptionsProps } from '@genfeedai/props/ui/model-selector/model-selector.props';
import ModelChoiceModelList from '@ui/dropdowns/model-selector/ModelChoiceModelList';
import {
  findModelByKey,
  getModelChoiceRows,
  isTextChoiceType,
} from '@ui/dropdowns/model-selector/model-selector.utils';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@ui/primitives/collapsible';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { useTranslations } from 'next-intl';

const AUTO_VALUE = 'auto';

/**
 * The results one type offers: Auto, each choice with the model it runs today,
 * and the exact models kept behind one closed line.
 */
export default function ModelChoiceOptions({
  creditsAvailable,
  favoriteModelKeys,
  hasImageInput = false,
  isAutoAvailable,
  models,
  onChange,
  onFavoriteToggle,
  selection,
  type,
}: ModelChoiceOptionsProps) {
  const translate = useTranslations('ui.modelChoice');
  const choiceType = isGenerationChoiceType(type) ? type : undefined;
  const rows = getModelChoiceRows({
    creditsAvailable,
    hasImageInput,
    models,
    type,
  });
  const hasChoices = rows.length > 0;
  const selectedModel = findModelByKey(models, selection.modelKey);
  const isAuto = !selection.choiceId && !selection.modelKey;

  function handleChoice(value: string): void {
    onChange({ choiceId: value === AUTO_VALUE ? '' : value, modelKey: '' });
  }

  const modelList = (
    <ModelChoiceModelList
      creditsAvailable={isTextChoiceType(type) ? null : creditsAvailable}
      favoriteModelKeys={favoriteModelKeys}
      models={models}
      onFavoriteToggle={onFavoriteToggle}
      onSelect={(modelKey) => onChange({ choiceId: '', modelKey })}
      selectedModelKey={selectedModel?.key ?? ''}
    />
  );

  return (
    <>
      {isAutoAvailable || hasChoices ? (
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
          {rows.map(({ costLabel, id, lockReason, modelLabel }) => (
            <OptionTile
              description={
                <>
                  <span className="block">
                    {translate(`choices.${choiceType}.${id}`)}
                  </span>
                  <span className="block truncate">
                    {lockReason ?? translate('now', { model: modelLabel })}
                  </span>
                </>
              }
              isUnavailable={Boolean(lockReason)}
              key={id}
              title={translate(`names.${id}`)}
              trailing={
                costLabel ? (
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {costLabel}
                  </span>
                ) : undefined
              }
              value={id}
            />
          ))}
        </OptionTileGroup>
      ) : null}

      {hasChoices ? (
        <Collapsible defaultOpen={Boolean(selection.modelKey)}>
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
              <p className="text-xs text-muted-foreground">
                {translate('specificModelHint')}
              </p>
              {modelList}
            </div>
          </CollapsibleContent>
        </Collapsible>
      ) : (
        modelList
      )}
    </>
  );
}
