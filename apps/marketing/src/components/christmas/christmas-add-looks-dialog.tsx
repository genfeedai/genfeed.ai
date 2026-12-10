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
import {
  MOST_POPULAR_PACK_PHOTOS,
  maxLooksFor,
  packPrice,
  packsFor,
} from './christmas-format';
import ChristmasLookPicker from './christmas-look-picker';
import ChristmasPackPicker from './christmas-pack-picker';

export interface ChristmasAddLooksDialogProps {
  config: EventPageConfig;
  copy: ChristmasCopy;
  locale: MarketingLocale;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  token: string;
}

/** Pick more looks for the same photo and pay for them at the extra-look price. */
export default function ChristmasAddLooksDialog({
  config,
  copy,
  locale,
  onOpenChange,
  open,
  token,
}: ChristmasAddLooksDialogProps): React.ReactElement {
  const [photos, setPhotos] = useState(
    () =>
      packsFor(config, locale).find(
        (pack) => pack.photos === MOST_POPULAR_PACK_PHOTOS,
      )?.photos ??
      packsFor(config, locale)[0]?.photos ??
      1,
  );
  const [selected, setSelected] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [isPaying, setIsPaying] = useState(false);
  const maxLooks = maxLooksFor(config, photos, locale);
  const total = packPrice(config, photos, locale);

  /** A pack covers at most `maxLooks` looks: the newest picks stay. */
  function chooseLooks(keys: string[]) {
    setSelected(keys.length > maxLooks ? keys.slice(-maxLooks) : keys);
  }

  function choosePack(next: number) {
    setPhotos(next);
    setSelected((current) =>
      current.slice(0, maxLooksFor(config, next, locale)),
    );
  }

  async function handleAdd() {
    if (selected.length === 0 || isPaying) {
      return;
    }
    setError('');
    setIsPaying(true);
    try {
      const { url } = await addEventLooks(token, selected, photos, locale);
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
          <DialogDescription>{copy.photos.addMoreBody}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          <p className="mb-2 text-sm font-semibold">
            {copy.looksStep.packTitle}
          </p>
          <ChristmasPackPicker
            config={config}
            copy={copy}
            locale={locale}
            onChange={choosePack}
            value={photos}
          />
          <p className="mb-2 mt-5 text-sm text-muted-foreground">
            {fillCopy(copy.looksStep.pickUpTo, {
              n: countLabel(copy, 'looks', maxLooks, locale),
            })}
          </p>
          <ChristmasLookPicker
            ariaLabel={copy.photos.addMore}
            copy={copy}
            looks={config.looks}
            onChange={chooseLooks}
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
            {countLabel(copy, 'photos', photos, locale)}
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
