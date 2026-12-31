'use client';

import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@ui/primitives/dialog';
import { useTranslations } from 'next-intl';
import IngredientTabsCaptions from '@/features/ingredients/components/tabs/captions/IngredientTabsCaptions';
import type { VideoCaptionsDialogProps } from '@/props/content/ingredient.props';

/** Writes down what a video says and makes a copy with it on the picture. */
export default function VideoCaptionsDialog({
  onClose,
  video,
}: VideoCaptionsDialogProps) {
  const translate = useTranslations('pages.ingredientTabs');

  return (
    <Dialog onOpenChange={(isOpen) => !isOpen && onClose()} open>
      <DialogContent>
        <DialogHeader className="pr-8">
          <DialogTitle>{translate('addCaptions')}</DialogTitle>
          <DialogDescription>
            {translate('addCaptionsDescription')}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <IngredientTabsCaptions ingredient={video} />
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
