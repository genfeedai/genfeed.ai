'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { useIsPageLoaded } from '@genfeedai/hooks/ui/use-is-page-loaded/use-is-page-loaded';
import type { PromptBarSuggestionItem } from '@genfeedai/props/prompt-bars/prompt-bar-suggestion-item.props';
import { Button } from '@ui/primitives/button';
import { SimpleTooltip } from '@ui/primitives/tooltip';
import Image from 'next/image';
import { Fragment, memo, type ReactElement, useState } from 'react';

const WHITESPACE_RUNS_PATTERN = /\s+/g;

interface PromptBarSuggestionsProps {
  suggestions: PromptBarSuggestionItem[];
  onSuggestionSelect: (item: PromptBarSuggestionItem) => void;
  isDisabled?: boolean;
  className?: string;
  /** The translated name of the group of suggestions. */
  ariaLabel?: string;
  /** The suggestion shown as chosen (a ring, `aria-pressed`). Leave out when picking never sticks. */
  activeId?: string;
  /**
   * `cards` = Codex-style tiles; `chips` = compact pills; `pictures` = a
   * gallery of what each prompt makes, two across on phones and four on
   * desktop. A `pictures` suggestion without a working picture is left out.
   */
  variant?: 'cards' | 'chips' | 'pictures';
}

/**
 * Every chip row and card grid in the app shows at most this many; only the
 * `pictures` gallery shows all it is given. Callers pass the brand's own suggestions first and a fallback after,
 * and never choose a count.
 */
export const PROMPT_BAR_SUGGESTION_LIMIT = 3;

const TOOLTIP_MAX_LENGTH = 160;
/** A picture's label is cut after three lines; a longer one needs the tooltip. */
const PICTURE_LABEL_MAX_LENGTH = 60;

function normalize(value: string | undefined): string {
  return value?.trim().replace(WHITESPACE_RUNS_PATTERN, ' ') ?? '';
}

function truncateTooltip(text: string): string {
  return text.length > TOOLTIP_MAX_LENGTH
    ? `${text.slice(0, TOOLTIP_MAX_LENGTH).trimEnd()}…`
    : text;
}

/**
 * Hovering a suggestion explains what the tile does when its text is cut
 * short: the description (chips hide it), else the prompt a click sends,
 * trimmed to a sentence or two. Anything the tile already shows, or that only
 * repeats its label, is never repeated, so such a tile gets no tooltip.
 */
export function resolveSuggestionTooltip(
  suggestion: PromptBarSuggestionItem,
  isCards: boolean,
): string | null {
  const shown = [
    normalize(suggestion.label),
    ...(isCards ? [normalize(suggestion.description)] : []),
  ].map((text) => text.toLowerCase());
  const candidates = isCards
    ? [suggestion.prompt]
    : [suggestion.description, suggestion.prompt];
  for (const candidate of candidates) {
    const text = normalize(candidate);
    if (text && !shown.includes(text.toLowerCase())) {
      return truncateTooltip(text);
    }
  }
  return null;
}

const PromptBarSuggestions = memo(function PromptBarSuggestions({
  suggestions,
  onSuggestionSelect,
  isDisabled = false,
  className,
  ariaLabel = 'Prompt suggestions',
  activeId,
  variant = 'chips',
}: PromptBarSuggestionsProps): ReactElement | null {
  const [failedThumbnailIds, setFailedThumbnailIds] = useState<
    ReadonlySet<string>
  >(new Set());
  // A gallery is megabytes of pictures: the page's own code goes first.
  const isPageLoaded = useIsPageLoaded();
  const isPictures = variant === 'pictures';
  const visibleSuggestions = isPictures
    ? suggestions.filter(
        ({ id, thumbnailUrl }) => thumbnailUrl && !failedThumbnailIds.has(id),
      )
    : suggestions.slice(0, PROMPT_BAR_SUGGESTION_LIMIT);

  if (visibleSuggestions.length === 0) {
    return null;
  }

  const isCards = variant === 'cards' || isPictures;

  return (
    <div
      className={cn(
        'w-full min-w-0 max-w-full',
        isCards
          ? cn(
              'grid gap-2',
              isPictures
                ? 'grid-cols-2 lg:grid-cols-4'
                : 'grid-cols-1 sm:grid-cols-3',
            )
          : 'flex min-w-0 flex-wrap items-center justify-center gap-2',
        className,
      )}
      aria-label={ariaLabel}
      role="toolbar"
    >
      {visibleSuggestions.map((suggestion) => {
        const tooltip =
          isPictures && suggestion.label.length > PICTURE_LABEL_MAX_LENGTH
            ? truncateTooltip(normalize(suggestion.prompt))
            : resolveSuggestionTooltip(suggestion, isCards);
        // A thumbnail that fails to load falls back to the icon tile.
        const thumbnailUrl = failedThumbnailIds.has(suggestion.id)
          ? undefined
          : suggestion.thumbnailUrl;
        const button = (
          <Button
            key={suggestion.id}
            variant={ButtonVariant.UNSTYLED}
            ariaLabel={suggestion.label}
            aria-pressed={
              activeId === undefined ? undefined : activeId === suggestion.id
            }
            className={cn(
              'h-auto min-w-0 max-w-full text-left normal-case tracking-normal',
              isCards
                ? cn(
                    'flex min-h-[5.5rem] w-full flex-col items-start rounded-card border border-border bg-background text-foreground/90 shadow-md shadow-black/20 transition-colors hover:border-border/80 hover:bg-card',
                    thumbnailUrl
                      ? 'gap-0 overflow-hidden'
                      : 'gap-2.5 px-3.5 py-3.5',
                  )
                : // Pills sit on the same plane as the prompt bar below them.
                  'inline-flex max-w-[min(100%,18rem)] items-center rounded-full border border-border bg-accent px-3.5 py-2 text-xs hover:bg-hover',
              activeId === suggestion.id && 'ring-2 ring-primary',
              isDisabled && 'pointer-events-none opacity-50',
            )}
            isDisabled={isDisabled}
            withWrapper={false}
            onClick={() => {
              onSuggestionSelect(suggestion);
            }}
          >
            {isCards ? (
              <span
                className={cn(
                  'flex w-full min-w-0 flex-col items-start',
                  thumbnailUrl ? 'gap-0' : 'gap-2.5',
                )}
              >
                {thumbnailUrl ? (
                  <span
                    aria-hidden="true"
                    className={cn(
                      'relative aspect-[3/2] w-full overflow-hidden bg-muted/40',
                      isPictures && 'lg:aspect-[4/5]',
                    )}
                  >
                    {isPageLoaded || !isPictures ? (
                      <Image
                        alt=""
                        className="object-cover"
                        fill
                        loading="lazy"
                        onError={() => {
                          setFailedThumbnailIds((current) =>
                            new Set(current).add(suggestion.id),
                          );
                        }}
                        sizes={
                          isPictures
                            ? '(min-width: 1024px) 18rem, 50vw'
                            : '(min-width: 640px) 14rem, 100vw'
                        }
                        src={thumbnailUrl}
                        // Trend pictures come from any social network's own host.
                        unoptimized={isPictures}
                      />
                    ) : null}
                  </span>
                ) : suggestion.icon ? (
                  <span className="flex shrink-0" aria-hidden="true">
                    {suggestion.icon}
                  </span>
                ) : null}
                <span
                  className={cn(
                    'flex w-full min-w-0 flex-col items-start gap-2.5',
                    thumbnailUrl && 'gap-1 px-3.5 pb-3.5 pt-3',
                  )}
                >
                  <span
                    className={cn(
                      'break-words text-left text-sm font-medium leading-snug text-foreground/90',
                      isPictures && 'line-clamp-3',
                    )}
                  >
                    {suggestion.label}
                  </span>
                  {suggestion.description ? (
                    <span
                      className={cn(
                        'break-words text-left text-2xs leading-snug text-muted-foreground',
                        isPictures && 'line-clamp-2',
                      )}
                    >
                      {suggestion.description}
                    </span>
                  ) : null}
                </span>
              </span>
            ) : (
              <span className="flex min-w-0 items-center gap-2">
                {suggestion.icon ? (
                  <span
                    className="flex size-4 shrink-0 items-center justify-center [&>svg]:size-4"
                    aria-hidden="true"
                  >
                    {suggestion.icon}
                  </span>
                ) : null}
                <span className="truncate text-sm font-medium text-foreground/90">
                  {suggestion.label}
                </span>
              </span>
            )}
          </Button>
        );

        return tooltip ? (
          <SimpleTooltip
            key={suggestion.id}
            label={tooltip}
            contentClassName="max-w-xs whitespace-normal break-words text-left leading-snug normal-case tracking-normal"
            position="top"
            isDisabled={isDisabled}
          >
            {button}
          </SimpleTooltip>
        ) : (
          <Fragment key={suggestion.id}>{button}</Fragment>
        );
      })}
    </div>
  );
});

export default PromptBarSuggestions;
