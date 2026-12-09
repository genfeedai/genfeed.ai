'use client';

import { ButtonSize } from '@genfeedai/contracts';
import type { EventPageConfig } from '@genfeedai/contracts/constants';
import { Button } from '@ui/primitives/button';
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import Spinner from '@ui/primitives/spinner';
import { countLabel, fillCopy } from '@website-src/i18n/copy/christmas';
import type { ChristmasCopy } from '@website-src/i18n/copy/christmas-types';
import type { MarketingLocale } from '@website-src/i18n/locale-codes';
import { useState } from 'react';
import { addEventLooks } from './christmas-api';
import { formatUsd } from './christmas-format';
import ChristmasLookPicker from './christmas-look-picker';

export interface ChristmasAddLooksDialogProps {
  config: EventPageConfig;
  copy: ChristmasCopy;
  /** Looks the order already has: not offered again. */
  haveKeys: readonly string[];
  locale: MarketingLocale;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  token: string;
}

/** Pick more looks for the same photo and pay for them at the extra-look price. */
export default function ChristmasAddLooksDialog({
  config,
  copy,
  haveKeys,
  locale,
  onOpenChange,
  open,
  token,
}: ChristmasAddLooksDialogProps): React.ReactElement {
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [isPaying, setIsPaying] = useState(false);
  const offered = config.looks.filter((look) => !haveKeys.includes(look.key));
  const total = formatUsd(
    // Added looks are all charged at the extra-look price.
    selected.length * config.pricing.extraLookCents,
  );

  async function handleAdd() {
    if (selected.length === 0 || isPaying) {
      return;
    }
    setError('');
    setIsPaying(true);
    try {
      const { url } = await addEventLooks(token, selected, locale);
      if (!url) {
        throw new Error('Checkout URL missing');
      }
      window.location.assign(url);
    } catch {
      setIsPaying(false);
      setError(copy.photos.addFailed);
    }
  }

  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <DialogContent className="max-h-dvh max-w-md" showCloseButton>
        <DialogHeader>
          <DialogTitle className="text-2xl">{copy.photos.addMore}</DialogTitle>
          <DialogDescription>
            {offered.length === 0
              ? copy.photos.pickNone
              : fillCopy(copy.photos.addMoreBody, {
                  price: formatUsd(config.pricing.extraLookCents),
                })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <ChristmasLookPicker
            ariaLabel={copy.photos.addMore}
            copy={copy}
            looks={offered}
            onChange={setSelected}
            selected={selected}
          />
        </DialogBody>
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <DialogFooter className="sm:flex-col">
          <p className="text-sm text-muted-foreground">
            {countLabel(copy, 'looks', selected.length, locale)}
            {' · '}
            {total}
          </p>
          <Button
            className="w-full"
            disabled={selected.length === 0 || isPaying}
            onClick={() => void handleAdd()}
            size={ButtonSize.PUBLIC}
          >
            {isPaying ? <Spinner className="size-4" /> : copy.photos.addMore}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
