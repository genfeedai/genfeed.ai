'use client';

import type { PromptBarSuggestionItem } from '@genfeedai/props/prompt-bars/prompt-bar-suggestion-item.props';
import { starterThumbnail } from '@helpers/media/starter/starter-thumbnail.helper';
import CreativeAppStarterCards from '@ui/layout/creative-app-starter-cards/CreativeAppStarterCards';
import { Lightbulb } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import { useTurboBrandIdeas } from '@/features/workflows/hooks/use-turbo-brand-ideas';
import type { TurboPresetCardsProps } from '@/features/workflows/props/turbo-presets.props';
import { TURBO_PRESETS } from './turbo-presets';

/**
 * The three Turbo starters, in the shared suggestion tiles. They are the
 * agent's ideas for this brand (an angle, formats and batch size written from
 * the brand kit and what has performed); a brand with no approved kit, or none
 * yet, gets the brand-neutral starters. The agent's ideas are an LLM call, so
 * the brand-neutral starters paint at once and the ideas replace them when
 * they arrive. A click fills the prompt, the format and the idea count; it
 * never creates anything.
 */
export default function TurboPromptCards({
  brandId,
  isDisabled = false,
  onSelect,
}: TurboPresetCardsProps): ReactElement | null {
  const translate = useTranslations('pages.turboProjects.presets');
  const { isBrandApproved, proposals } = useTurboBrandIdeas(brandId);

  const hasIdeas = isBrandApproved && proposals.length > 0;
  const suggestions: PromptBarSuggestionItem[] = hasIdeas
    ? proposals.map((proposal, index) => ({
        description: proposal.why,
        icon: <Lightbulb />,
        id: String(index),
        label: proposal.title,
        prompt: proposal.angle,
      }))
    : TURBO_PRESETS.map((preset) => {
        const Icon = preset.icon;
        return {
          description: translate(`items.${preset.id}.description`),
          icon: <Icon />,
          id: preset.id,
          label: translate(`items.${preset.id}.title`),
          prompt: preset.angle,
          thumbnailUrl: starterThumbnail('turbo', preset.id),
        };
      });

  return (
    <CreativeAppStarterCards
      isDisabled={isDisabled}
      notice={
        isBrandApproved ? null : (
          <p
            className="text-center text-sm text-muted-foreground"
            data-testid="turbo-brand-approval"
          >
            {translate('needsBrandApproval')}
          </p>
        )
      }
      onSelect={(suggestion) => {
        const starter = hasIdeas
          ? proposals[Number(suggestion.id)]
          : TURBO_PRESETS.find((candidate) => candidate.id === suggestion.id);
        if (starter) onSelect(starter, suggestion.label);
      }}
      suggestions={suggestions}
      testId="turbo-prompt-cards"
    />
  );
}
