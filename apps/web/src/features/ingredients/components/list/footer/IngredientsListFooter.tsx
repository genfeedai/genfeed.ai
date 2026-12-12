'use client';

import type { IIngredient } from '@genfeedai/contracts/interfaces';
import { LazyModalFolder } from '@/components/lazy/modal/LazyModal';
import type { IngredientsListFooterProps } from '@/features/ingredients/props/ingredients-list.props';
import LibraryMediaDialog from '@/features/library/overview/library-media-dialog';

export default function IngredientsListFooter({
  scope,
  brandId,
  mediaIngredients,
  lightboxOpen,
  lightboxIndex,
  onCloseLightbox,
  onFolderModalConfirm,
  showFolderModal = true,
}: IngredientsListFooterProps) {
  return (
    <>
      {mediaIngredients.length > 0 && (
        <LibraryMediaDialog
          startIndex={lightboxIndex}
          open={lightboxOpen}
          onClose={onCloseLightbox}
          items={mediaIngredients as IIngredient[]}
        />
      )}

      {showFolderModal ? (
        <LazyModalFolder
          onConfirm={onFolderModalConfirm}
          brandId={brandId || undefined}
          scope={scope}
        />
      ) : null}
    </>
  );
}
