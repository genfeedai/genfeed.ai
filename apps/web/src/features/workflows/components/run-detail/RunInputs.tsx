'use client';

import { formatEnumLabel } from '@genfeedai/contracts';
import { createLibraryAssetRoute } from '@genfeedai/contracts/constants';
import {
  getIngredientDimensionsLabel,
  getIngredientDurationLabel,
  getIngredientFormatLabel,
  getIngredientModelLabel,
  getIngredientPromptText,
} from '@genfeedai/utils/media/ingredient-ledger.util';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import Card from '@ui/card/Card';
import CollectionSection from '@ui/collection/CollectionSection';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useMemo } from 'react';
import IngredientThumbnail from '@/components/ingredients/ingredient-thumbnail/IngredientThumbnail';
import RecordFactLine from '@/components/record-detail/RecordFactLine';
import RunTextBlock from '@/features/workflows/components/run-detail/RunTextBlock';
import { useRunOutputs } from '@/features/workflows/hooks/use-run-outputs';
import type { RunSectionProps } from '@/features/workflows/props/run-inspector.props';
import {
  getReferenceCandidateIds,
  getRunInputTexts,
  isRunReference,
} from '@/features/workflows/utils/run-content';
import { useIngredientsById } from '@/hooks/media/use-ingredients-by-id';

/** Longer than this reads as a text, not as a setting on one line. */
const SETTING_MAX_CHARS = 60;
const PROMPT_KEY = /prompt/i;

/** What went in: the prompt, the reference pictures and the settings. */
export default function RunInputs({ execution }: RunSectionProps) {
  const translate = useTranslations('pages.automation.workflows.runDetail');
  const { href } = useOrgUrl();
  const { ingredients, outputs } = useRunOutputs(execution);

  const candidateIds = useMemo(
    () =>
      // Wait for the outputs: until then an asset the run made looks like one
      // it was given.
      outputs
        ? getReferenceCandidateIds(
            execution,
            outputs.map((output) => output.id),
          )
        : [],
    [execution, outputs],
  );
  const candidates = useIngredientsById(candidateIds);
  const references = candidateIds.flatMap((id) => {
    const ingredient = candidates.get(id);
    return ingredient && isRunReference(ingredient, execution)
      ? [ingredient]
      : [];
  });

  const inputs = getRunInputTexts(execution);
  const isPrompt = (key: string) => PROMPT_KEY.test(key);
  const texts = inputs.filter(
    ({ key, value }) => isPrompt(key) || value.length > SETTING_MAX_CHARS,
  );
  const settings = inputs.filter((input) => !texts.includes(input));

  const main = outputs
    ?.flatMap((output) => ingredients.get(output.id) ?? [])
    .at(0);
  const mainPrompt = main ? getIngredientPromptText(main) : null;
  if (texts.length === 0 && mainPrompt) {
    texts.push({
      key: 'asset-prompt',
      label: translate('prompt'),
      value: mainPrompt,
    });
  }
  const models = [
    ...new Set(
      (execution.accounting?.nodes ?? []).flatMap((node) => node.model ?? []),
    ),
  ];
  const facts = [
    {
      id: 'model',
      label: translate('model'),
      value:
        models.join(', ') || (main ? getIngredientModelLabel(main) : undefined),
    },
    {
      id: 'format',
      label: translate('format'),
      value: main
        ? (getIngredientDimensionsLabel(main) ?? getIngredientFormatLabel(main))
        : undefined,
    },
    {
      id: 'length',
      label: translate('length'),
      value: main ? getIngredientDurationLabel(main) : undefined,
    },
    ...settings.map(({ key, label, value }) => ({ id: key, label, value })),
  ].filter((fact) => fact.value);

  if (texts.length === 0 && references.length === 0 && facts.length === 0) {
    return null;
  }

  return (
    <CollectionSection title={translate('inputs')}>
      <Card>
        {texts.map(({ key, label, value }) => (
          <RunTextBlock key={key} label={label} text={value} />
        ))}
        {references.length > 0 ? (
          <div className="flex flex-col gap-2">
            <h3 className="text-sm font-medium text-foreground">
              {translate('references')}
            </h3>
            <ul className="flex flex-wrap gap-2">
              {references.map((ingredient) => (
                <li key={ingredient.id}>
                  <Link
                    aria-label={
                      ingredient.metadataLabel ||
                      formatEnumLabel(ingredient.category) ||
                      ingredient.category
                    }
                    className="relative block size-24 overflow-hidden rounded-md bg-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                    href={href(
                      createLibraryAssetRoute(
                        ingredient.category,
                        ingredient.id,
                      ),
                    )}
                  >
                    <IngredientThumbnail
                      alt=""
                      className="object-cover"
                      ingredient={ingredient}
                      sizes="6rem"
                    />
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <RecordFactLine facts={facts} />
      </Card>
    </CollectionSection>
  );
}
