'use client';

import type { PromptBarSuggestionItem } from '@genfeedai/props/prompt-bars/prompt-bar-suggestion-item.props';
import { starterThumbnail } from '@helpers/media/starter/starter-thumbnail.helper';
import CreativeAppStarterCards from '@ui/layout/creative-app-starter-cards/CreativeAppStarterCards';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';
import type { MotionPromptCardsProps } from '@/features/motion/props/motion-presets.props';
import { MOTION_PRESETS } from '../data/motion-presets';

/**
 * The Motion starters as prompt cards, in the same tiles as the Agent and
 * Turbo. A click fills the prompt, the name and the canvas size; it never
 * asks for a quote or starts a render.
 */
export default function MotionPromptCards({
  isDisabled = false,
  onSelect,
}: MotionPromptCardsProps): ReactElement {
  const translate = useTranslations('pages.studioMotion.presets.items');
  const suggestions: PromptBarSuggestionItem[] = MOTION_PRESETS.map(
    (preset) => {
      const Icon = preset.icon;
      return {
        description: translate(`${preset.id}.description`),
        icon: <Icon />,
        id: preset.id,
        label: translate(`${preset.id}.title`),
        prompt: preset.prompt,
        thumbnailUrl: starterThumbnail('motion', preset.id),
      };
    },
  );

  return (
    <CreativeAppStarterCards
      isDisabled={isDisabled}
      onSelect={(suggestion) => {
        const preset = MOTION_PRESETS.find(
          (candidate) => candidate.id === suggestion.id,
        );
        if (preset) onSelect(preset);
      }}
      suggestions={suggestions}
      testId="motion-prompt-cards"
    />
  );
}
