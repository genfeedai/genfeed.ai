'use client';

import type { EventLook } from '@genfeedai/contracts/constants';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import { Check } from 'lucide-react';
import { lookText } from './christmas-format';
import ChristmasTile from './christmas-tile';

export interface ChristmasLookPickerProps {
  ariaLabel: string;
  copy: ChristmasCopy;
  looks: readonly EventLook[];
  onChange: (keys: string[]) => void;
  selected: readonly string[];
}

/** The looks as two columns of tiles; each tile toggles. */
export default function ChristmasLookPicker({
  ariaLabel,
  copy,
  looks,
  onChange,
  selected,
}: ChristmasLookPickerProps): React.ReactElement {
  return (
    <OptionTileGroup
      ariaLabel={ariaLabel}
      columns={2}
      onValueChange={onChange}
      type="multiple"
      value={selected}
    >
      {looks.map((look) => {
        const text = lookText(copy, look);
        const isSelected = selected.includes(look.key);
        return (
          <OptionTile
            className="gap-2 p-2"
            description={text.description}
            key={look.key}
            layout="stack"
            title={text.label}
            value={look.key}
          >
            <span className="relative order-first block">
              <ChristmasTile coverUrl={look.coverUrl} lookKey={look.key} />
              {isSelected ? (
                <span className="absolute right-2 top-2 flex size-6 items-center justify-center rounded-full bg-foreground text-background">
                  <Check aria-hidden="true" className="size-4" />
                </span>
              ) : null}
            </span>
          </OptionTile>
        );
      })}
    </OptionTileGroup>
  );
}
