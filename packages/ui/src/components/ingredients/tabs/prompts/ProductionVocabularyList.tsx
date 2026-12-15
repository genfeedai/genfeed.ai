'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import type { ProductionVocabularyListProps } from '@genfeedai/props/ui/generation-setup/generation-harness.props';
import { SLOT_SOURCE_BADGE_VARIANT } from '@ui/ingredients/tabs/prompts/structured-prompt-blocks.util';
import { useVocabularyDefinitions } from '@ui/ingredients/tabs/prompts/use-vocabulary-definitions';
import { Badge } from '@ui/primitives/badge';
import { Button } from '@ui/primitives/button';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

const COLLAPSED_TERM_COUNT = 4;

/**
 * The professional terms a generation's prompt used, each with the user's own
 * words it stands for and what it means. Term names stay in English, as they
 * appear in the prompt and on set.
 */
export default function ProductionVocabularyList({
  className,
  vocabulary,
}: ProductionVocabularyListProps) {
  const translate = useTranslations('ui.generationHarness.vocabulary');
  const translateSource = useTranslations(
    'ui.generationHarness.structuredPrompt.source',
  );
  const definitions = useVocabularyDefinitions();
  const [isExpanded, setIsExpanded] = useState(false);

  // A saved receipt can name a term that was since removed.
  const entries = vocabulary.filter(({ termId }) => definitions?.[termId]);
  if (entries.length === 0) return null;

  const hiddenCount = entries.length - COLLAPSED_TERM_COUNT;
  const visibleEntries = isExpanded
    ? entries
    : entries.slice(0, COLLAPSED_TERM_COUNT);

  return (
    <div
      className={cn('space-y-2.5', className)}
      data-testid="production-vocabulary"
    >
      <div className="space-y-1">
        <p className="text-xs font-medium text-muted-foreground">
          {translate('title')}
        </p>
        <p className="text-xs text-muted-foreground">{translate('hint')}</p>
      </div>
      <dl className="space-y-2.5">
        {visibleEntries.map(({ heard, source, term, termId }) => (
          <div key={termId} className="space-y-0.5">
            <dt className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-medium" lang="en">
                {term}
              </span>
              <Badge
                className="h-4 px-1.5 text-2xs font-medium"
                variant={SLOT_SOURCE_BADGE_VARIANT[source]}
              >
                {translateSource(source)}
              </Badge>
            </dt>
            {heard ? (
              <dd className="break-words text-xs text-muted-foreground">
                {translate('heardAs', { words: heard })}
              </dd>
            ) : null}
            <dd className="text-sm leading-relaxed text-foreground">
              {definitions?.[termId]}
            </dd>
          </div>
        ))}
      </dl>
      {hiddenCount > 0 ? (
        <Button
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((expanded) => !expanded)}
          size={ButtonSize.INLINE}
          textTransform="none"
          variant={ButtonVariant.GHOST}
          withWrapper={false}
        >
          {isExpanded ? (
            <ChevronDown aria-hidden="true" className="size-3.5" />
          ) : (
            <ChevronRight aria-hidden="true" className="size-3.5" />
          )}
          <span>
            {isExpanded
              ? translate('showLess')
              : translate('showMore', { count: hiddenCount })}
          </span>
        </Button>
      ) : null}
    </div>
  );
}
