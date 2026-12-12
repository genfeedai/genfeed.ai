'use client';

import { ButtonVariant } from '@genfeedai/contracts';
import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { Button } from '@ui/primitives/button';
import { hoverRevealClassName } from '@ui/styles/hover-reveal';
import { MEDIA_SELECTION } from '@ui/styles/media-actions';
import { Check } from 'lucide-react';
import type { MouseEvent } from 'react';

type MasonrySelectionToggleProps<T extends IIngredient> = {
  ingredient: T;
  isSelected: boolean;
  onToggleSelection: (ingredient: T) => void;
};

export default function MasonrySelectionToggle<T extends IIngredient>({
  ingredient,
  isSelected,
  onToggleSelection,
}: MasonrySelectionToggleProps<T>): React.ReactElement {
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    event.preventDefault();
    onToggleSelection(ingredient);
  };

  return (
    <div
      className={cn(
        'quick-actions-wrapper absolute top-2 left-2 z-50 transition-opacity duration-200',
        isSelected
          ? 'pointer-events-auto opacity-100'
          : hoverRevealClassName({ focus: 'within' }),
      )}
      role="presentation"
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <Button
        ariaLabel={isSelected ? 'Deselect asset' : 'Select asset'}
        aria-pressed={isSelected}
        className={cn(
          MEDIA_SELECTION,
          !isSelected &&
            'text-transparent hover:text-white/60' /* design-system-allow-content-color -- media overlay */,
        )}
        data-testid={`masonry-select-${ingredient.id}`}
        onClick={handleClick}
        type="button"
        variant={ButtonVariant.UNSTYLED}
        withWrapper={false}
      >
        <Check className="size-3.5" strokeWidth={3} />
      </Button>
    </div>
  );
}
