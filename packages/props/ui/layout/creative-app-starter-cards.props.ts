import type { PromptBarSuggestionItem } from '@genfeedai/props/prompt-bars/prompt-bar-suggestion-item.props';
import type { ReactNode } from 'react';

export interface CreativeAppStarterCardsProps {
  /** The starter shown as chosen (a ring). Leave out when picking never sticks. */
  activeId?: string;
  isDisabled?: boolean;
  /** A line above the cards: a brand approval hint, a loading note. */
  notice?: ReactNode;
  /** Called with the starter that was clicked. */
  onSelect: (suggestion: PromptBarSuggestionItem) => void;
  /** The starters; the grid shows the first three. */
  suggestions: PromptBarSuggestionItem[];
  testId?: string;
}
