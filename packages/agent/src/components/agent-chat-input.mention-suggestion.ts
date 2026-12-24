import { createSuggestionPopupRenderer } from '@ui/prompt-editor/suggestion-popup.util';
import type { ComponentType } from 'react';

export function buildMentionSuggestion<T>({
  component,
  getItems,
}: {
  component: ComponentType<{ items: T[]; command: (item: T) => void }>;
  getItems: (query: string) => T[];
}) {
  return {
    items: ({ query }: { query: string }) => getItems(query),
    render: () => createSuggestionPopupRenderer(component),
  };
}
