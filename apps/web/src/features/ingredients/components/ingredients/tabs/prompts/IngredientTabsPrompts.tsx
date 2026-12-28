'use client';

import type { IPrompt } from '@genfeedai/contracts/interfaces';
import GenerationFileCheck from '@ui/ingredients/tabs/prompts/GenerationFileCheck';
import GenerationHarnessReceipt from '@ui/ingredients/tabs/prompts/GenerationHarnessReceipt';
import type { IngredientTabsPromptsProps } from '@/props/content/ingredient.props';

export default function IngredientTabsPrompts({
  ingredient,
}: IngredientTabsPromptsProps) {
  const receipt = ingredient?.generationHarness;
  // A joined or exported video has a file check and was never prompted.
  if (receipt?.judge && !receipt.originalPrompt && !ingredient?.promptText)
    return <GenerationFileCheck verdict={receipt.judge} />;

  const prompt = ingredient?.prompt as IPrompt;
  const hasCanonicalStructuredPrompt = Boolean(
    ingredient?.generationHarness?.structuredPrompt,
  );

  const originalValue =
    ingredient?.generationHarness?.originalPrompt ||
    ingredient?.promptText ||
    'No prompt available.';

  const extraRows = hasCanonicalStructuredPrompt
    ? [
        {
          label: 'Font Family',
          value: prompt?.fontFamily || 'None',
        },
      ]
    : [
        { label: 'Style', value: prompt?.style || 'None' },
        { label: 'Mood', value: prompt?.mood || 'None' },
        { label: 'Camera', value: prompt?.camera || 'None' },
        {
          label: 'Font Family',
          value: prompt?.fontFamily || 'None',
        },
        {
          label: 'Blacklists',
          value: prompt?.blacklists?.length
            ? prompt.blacklists.join(', ')
            : 'None',
        },
      ];
  const visibleExtraRows = extraRows.filter((row) => row.value !== 'None');

  return (
    <div className="space-y-5">
      <div className="space-y-2">
        <h3 className="text-sm font-medium">Original prompt</h3>
        <p className="whitespace-pre-wrap break-words text-sm text-foreground">
          {originalValue}
        </p>
      </div>

      {ingredient?.generationHarness ? (
        <GenerationHarnessReceipt receipt={ingredient.generationHarness} />
      ) : null}

      {visibleExtraRows.length > 0 ? (
        <dl className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {visibleExtraRows.map((row) => (
            <div key={row.label} className="space-y-1">
              <dt className="text-sm font-medium text-muted-foreground">
                {row.label}
              </dt>
              <dd className="whitespace-pre-wrap break-words text-sm text-foreground">
                {row.value}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
    </div>
  );
}
