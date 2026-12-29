import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  useGalleryModal,
  useUploadModal,
} from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { IngredientCategory } from '@genfeedai/contracts';
import { MAX_CHARACTER_REFERENCES } from '@genfeedai/contracts/constants';
import type { CharacterReferenceItem } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { PersonasService } from '@services/content/personas.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef, useState } from 'react';
import type {
  CharacterReferencesControls,
  UseCharacterReferencesOptions,
} from '@/props/characters/characters-page.props';

export function useCharacterReferences({
  character,
  onChanged,
}: UseCharacterReferencesOptions): CharacterReferencesControls {
  const translate = useTranslations('common.settings.characters');
  const { brandId } = useBrand();
  const { openGallery } = useGalleryModal();
  const { openUpload } = useUploadModal();
  const getPersonasService = useAuthedService((token: string) =>
    PersonasService.getInstance(token),
  );
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );
  const [isBusy, setIsBusy] = useState(false);
  const isBusyRef = useRef(false);
  const referenceIds = character.referenceIngredientIds;
  const remaining = MAX_CHARACTER_REFERENCES - referenceIds.length;
  const isFull = remaining <= 0;

  const run = useCallback(
    async (
      request: (service: PersonasService) => Promise<CharacterReferenceItem[]>,
      errorKey: 'addFailed' | 'removeFailed' | 'reorderFailed',
    ) => {
      if (isBusyRef.current) {
        return;
      }
      isBusyRef.current = true;
      setIsBusy(true);
      try {
        const references = await request(await getPersonasService());
        onChanged(references);
      } catch (error: unknown) {
        logger.error('Failed to update character references', error);
        notificationsService.error(translate(`references.${errorKey}`));
      } finally {
        isBusyRef.current = false;
        setIsBusy(false);
      }
    },
    [getPersonasService, notificationsService, onChanged, translate],
  );

  const move = useCallback(
    async (index: number, direction: -1 | 1) => {
      const target = index + direction;
      if (target < 0 || target >= referenceIds.length) {
        return;
      }
      const next = [...referenceIds];
      const [moved] = next.splice(index, 1);
      if (moved === undefined) {
        return;
      }
      next.splice(target, 0, moved);
      await run(
        (service) => service.reorderReferences(character.id, next),
        'reorderFailed',
      );
    },
    [character.id, referenceIds, run],
  );

  const remove = useCallback(
    async (ingredientId: string) => {
      if (referenceIds.length <= 1) {
        return;
      }
      await run(
        (service) => service.removeReference(character.id, ingredientId),
        'removeFailed',
      );
    },
    [character.id, referenceIds.length, run],
  );

  const addPictures = useCallback(
    (ingredientIds: string[]) => {
      const added = ingredientIds.filter((id) => !referenceIds.includes(id));
      if (added.length === 0) {
        return;
      }
      if (added.length > remaining) {
        notificationsService.warning(
          translate('references.limit', { max: MAX_CHARACTER_REFERENCES }),
        );
        return;
      }
      void run(
        (service) => service.addReferences(character.id, added),
        'addFailed',
      );
    },
    [
      character.id,
      notificationsService,
      referenceIds,
      remaining,
      run,
      translate,
    ],
  );

  const add = useCallback(() => {
    openGallery({
      category: IngredientCategory.IMAGE,
      maxSelectableItems: remaining,
      onSelect: (items) =>
        addPictures(
          items.filter((item) => !item.isDeleted).map((item) => item.id),
        ),
      title: translate('references.galleryTitle'),
    });
  }, [addPictures, openGallery, remaining, translate]);

  // The files land in the brand's Library first, like any other upload.
  const upload = useCallback(() => {
    openUpload({
      category: IngredientCategory.IMAGE,
      isMultiple: true,
      maxFiles: remaining,
      onComplete: (uploaded) => addPictures(uploaded.map((item) => item.id)),
      parentId: brandId,
      parentModel: 'Brand',
    });
  }, [addPictures, brandId, openUpload, remaining]);

  return { add, isBusy, isFull, move, referenceIds, remove, upload };
}
