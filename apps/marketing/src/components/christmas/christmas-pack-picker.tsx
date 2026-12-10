'use client';

import type { EventPageConfig } from '@genfeedai/contracts/constants';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import { countLabel } from '@website-src/i18n/copy/christmas';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import {
  formatPrice,
  MOST_POPULAR_PACK_PHOTOS,
  packsFor,
} from './christmas-format';

export interface ChristmasPackPickerProps {
  config: EventPageConfig;
  copy: ChristmasCopy;
  locale: MarketingLocale;
  onChange: (photos: number) => void;
  /** Photos in the chosen pack. */
  value: number;
}

/** The packs as rows: how many photos, the price, and a tag on the one most people pick. */
export default function ChristmasPackPicker({
  config,
  copy,
  locale,
  onChange,
  value,
}: ChristmasPackPickerProps): React.ReactElement {
  return (
    <OptionTileGroup
      ariaLabel={copy.looksStep.packTitle}
      columns={1}
      onValueChange={(next) => onChange(Number(next))}
      value={String(value)}
    >
      {packsFor(config, locale).map((pack) => (
        <OptionTile
          description={
            pack.photos === MOST_POPULAR_PACK_PHOTOS
              ? copy.looksStep.popular
              : undefined
          }
          key={pack.photos}
          size="sm"
          title={countLabel(copy, 'photos', pack.photos, locale)}
          trailing={
            <span className="text-base font-semibold text-foreground">
              {formatPrice(pack.cents, locale)}
            </span>
          }
          value={String(pack.photos)}
        />
      ))}
    </OptionTileGroup>
  );
}
