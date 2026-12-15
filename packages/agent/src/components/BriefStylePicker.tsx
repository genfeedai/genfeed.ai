import { PostMediaThumbnail } from '@genfeedai/agent/components/PostMediaThumbnail';
import type { AgentBriefStyleOption } from '@genfeedai/contracts/interfaces';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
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
      className="space-y-2 border-t border-border/50 px-3 py-2.5"
      data-testid="brief-style-options"
    >
      <div className="text-xs">
        <p className="font-medium text-foreground">
          {translate('styleOptions')}
        </p>
        <p className="text-muted-foreground">{translate('styleOptionsHint')}</p>
      </div>
      <OptionTileGroup
        ariaLabel={translate('styleOptions')}
        columns={1}
        isDeselectable
        isDisabled={isDisabled}
        onValueChange={(id) =>
          onSelect(options.find((option) => option.media.ingredientId === id))
        }
        value={selectedId}
      >
        {options.map((option) => (
          <OptionTile
            description={option.title}
            icon={
              <PostMediaThumbnail label={option.title} media={option.media} />
            }
            key={option.media.ingredientId}
            size="sm"
            title={
              option.terms.length > 0 ? (
                <span lang="en">{option.terms.join(', ')}</span>
              ) : (
                translate('styleOptionImage')
              )
            }
            value={option.media.ingredientId}
          />
        ))}
      </OptionTileGroup>
    </section>
  );
}
