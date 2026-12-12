'use client';

import { ButtonSize, ButtonVariant } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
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
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { BrandDeleteBlockedDialogProps } from '@/props/characters/characters-page.props';

export default function BrandDeleteBlockedDialog({
  brandLabel,
  brandSlug,
  characters,
  onClose,
  orgSlug,
}: BrandDeleteBlockedDialogProps) {
  const translate = useTranslations('common.settings.characters.deleteBlocked');

  return (
    <Dialog
      open={characters.length > 0}
      onOpenChange={(isOpen) => {
        if (!isOpen) {
          onClose();
        }
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{translate('title')}</DialogTitle>
          <DialogDescription>
            {translate('description', { brand: brandLabel })}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <ul
            className="flex flex-col gap-1 text-sm"
            data-testid="blocked-list"
          >
            {characters.map((character) => (
              <li key={character.id}>
                {character.label}
                {character.handle ? (
                  <span className="text-muted-foreground">
                    {' '}
                    @{character.handle}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        </DialogBody>
        <DialogFooter>
          <Button
            data-testid="blocked-close"
            label={translate('close')}
            onClick={onClose}
            variant={ButtonVariant.GHOST}
          />
          {orgSlug && brandSlug ? (
            <Button
              asChild
              size={ButtonSize.SM}
              variant={ButtonVariant.LINK}
              withWrapper={false}
            >
              <Link
                href={createBrandAppRoute(
                  orgSlug,
                  brandSlug,
                  APP_ROUTES.LIBRARY.REFERENCES,
                )}
              >
                {translate('manage')}
              </Link>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
