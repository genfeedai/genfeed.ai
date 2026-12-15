import { PostMediaThumbnail } from '@genfeedai/agent/components/PostMediaThumbnail';
import { ButtonVariant } from '@genfeedai/contracts';
import type { AgentBriefStyleOption } from '@genfeedai/contracts/interfaces';
import { cn } from '@helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { useTranslations } from 'next-intl';
import type { ReactElement } from 'react';

interface BriefStylePickerProps {
  isDisabled: boolean;
  onSelect: (option: AgentBriefStyleOption | undefined) => void;
  options: readonly AgentBriefStyleOption[];
  selectedId?: string;
}

/**
 * The brand's own posts as looks to choose from, each with the professional
 * terms that describe it. Optional: a second press clears the choice. Terms
 * stay in English, as they appear in the prompt and on set.
 */
export function BriefStylePicker({
  isDisabled,
  onSelect,
  options,
  selectedId,
}: BriefStylePickerProps): ReactElement {
  const translate = useTranslations('agent.briefCard');
  return (
    <section
      aria-label={translate('styleOptions')}
      className="space-y-2 border-t border-border/50 px-3 py-2.5"
      data-testid="brief-style-options"
    >
      <div className="text-xs">
        <p className="font-medium text-foreground">
          {translate('styleOptions')}
        </p>
        <p className="text-muted-foreground">{translate('styleOptionsHint')}</p>
      </div>
      <div className="flex flex-col gap-1">
        {options.map((option) => {
          const isSelected = option.media.ingredientId === selectedId;
          return (
            <Button
              aria-pressed={isSelected}
              className={cn(
                'flex w-full min-w-0 items-center gap-3 rounded-lg p-1.5 text-left transition-colors',
                'hover:bg-foreground/5 disabled:cursor-not-allowed disabled:opacity-50',
                isSelected && 'bg-foreground/5 ring-1 ring-foreground/40',
              )}
              isDisabled={isDisabled}
              key={option.media.ingredientId}
              onClick={() => onSelect(isSelected ? undefined : option)}
              variant={ButtonVariant.UNSTYLED}
              withWrapper={false}
            >
              <PostMediaThumbnail label={option.title} media={option.media} />
              <span className="flex min-w-0 flex-1 flex-col gap-0.5 text-xs">
                {option.terms.length > 0 ? (
                  <span className="font-medium text-foreground" lang="en">
                    {option.terms.join(', ')}
                  </span>
                ) : (
                  <span className="font-medium text-foreground">
                    {translate('styleOptionImage')}
                  </span>
                )}
                <span className="truncate text-muted-foreground">
                  {option.title}
                </span>
              </span>
            </Button>
          );
        })}
      </div>
    </section>
  );
}
