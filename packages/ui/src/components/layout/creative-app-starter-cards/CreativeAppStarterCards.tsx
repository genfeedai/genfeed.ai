'use client';

import type { CreativeAppStarterCardsProps } from '@genfeedai/props/ui/layout/creative-app-starter-cards.props';
import PromptBarSuggestions from '@ui/prompt-bars/components/suggestions/PromptBarSuggestions';
import type { ReactElement } from 'react';

/**
 * The starter cards of every creative app's New pane: three tiles (picture,
 * title, one line) in one row once the pane is wide enough, stacked in one
 * column on a phone so each tile stays readable. Each app maps its own starters to
 * suggestions and decides what a click fills; the grid is not theirs to
 * change. Turbo, Storyboard, Clipper, Motion and Editor all render it, so the
 * five never drift apart.
 */
export default function CreativeAppStarterCards({
  activeId,
  isDisabled = false,
  notice,
  onSelect,
  suggestions,
  testId,
}: CreativeAppStarterCardsProps): ReactElement {
  return (
    <div
      className="@container flex w-full min-w-0 flex-col gap-3"
      data-testid={testId}
    >
      {notice}
      <PromptBarSuggestions
        activeId={activeId}
        className="grid grid-cols-1 @lg:grid-cols-3 [&>button]:w-full [&>button]:max-w-none"
        isDisabled={isDisabled}
        onSuggestionSelect={onSelect}
        suggestions={suggestions}
        variant="cards"
      />
    </div>
  );
}
