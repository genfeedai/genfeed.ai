import type { SuggestedAction } from '@genfeedai/agent/models/agent-suggested-action.model';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import PromptBarSuggestions from '@ui/prompt-bars/components/suggestions/PromptBarSuggestions';
import { BotMessageSquare } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useMemo } from 'react';

interface AgentChatSuggestionsBarProps {
  suggestedActions: SuggestedAction[];
  isReadOnly: boolean;
  layout?: 'compact' | 'dock' | 'equal';
  onSend: (prompt: string) => void;
}

export function AgentChatSuggestionsBar({
  suggestedActions,
  isReadOnly,
  layout = 'compact',
  onSend,
}: AgentChatSuggestionsBarProps): ReactElement | null {
  const translate = useTranslations('agent.dock');
  // Plan is a reachable mode via the composer's mode dropdown (#4672) — a
  // "use Plan mode" suggestion is no longer blanket-suppressed.
  const normalized = useMemo(() => {
    const next: Array<SuggestedAction & { id: string }> = [];
    for (let index = 0; index < suggestedActions.length; index += 1) {
      const action = suggestedActions[index];
      if (!action) {
        continue;
      }
      next.push({
        ...action,
        id: action.id ?? `suggested-action-${index}-${action.label}`,
      });
    }
    return next;
  }, [suggestedActions]);

  if (normalized.length === 0) {
    return null;
  }

  if (layout === 'dock') {
    return (
      <PromptBarSuggestions
        ariaLabel={translate('suggestionsAria')}
        className="grid-cols-3"
        isDisabled={isReadOnly}
        onSuggestionSelect={(action) => onSend(action.prompt)}
        suggestions={normalized.map((action) => ({
          ...action,
          icon: action.icon ?? <BotMessageSquare className="size-4" />,
        }))}
        variant="cards"
      />
    );
  }

  // Short follow-up labels (e.g. post-analytics "Create a remix") are
  // one-liner chips — PostHog-style. Cards when any item has a multi-line
  // description worth the taller tile, and always on the new-conversation
  // hero, where the starters sit as one row of equal tiles.
  const hasDescriptions = normalized.some((action) =>
    Boolean(action.description?.trim()),
  );

  // Columns follow the width of the column the chips sit in, not the
  // viewport: the agent + output layout puts them in a narrow left pane on a
  // wide screen, where viewport breakpoints squeezed four labels into "P...".
  return (
    <div className="@container w-full min-w-0">
      <PromptBarSuggestions
        suggestions={normalized}
        onSuggestionSelect={(action) => {
          // Full prompt is sent (or typed into the turn) — label stays short.
          onSend(action.prompt);
        }}
        isDisabled={isReadOnly}
        variant={hasDescriptions || layout === 'equal' ? 'cards' : 'chips'}
        className={
          layout === 'equal'
            ? cn(
                // `sm:` would put three tiles in a narrow pane on a wide
                // screen; the container queries below own the columns.
                'grid grid-cols-1 sm:grid-cols-1 [&>button]:w-full [&>button]:max-w-none',
                '@lg:grid-cols-3',
              )
            : undefined
        }
      />
    </div>
  );
}
