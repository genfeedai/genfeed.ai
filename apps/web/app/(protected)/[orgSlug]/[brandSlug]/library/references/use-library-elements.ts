import type { CreateLibraryElementInput } from '@genfeedai/contracts/interfaces';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import {
  LibraryElementsService,
  type UpdateLibraryElementInput,
} from '@services/content/library-elements.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useRef, useState } from 'react';
import type {
  LibraryElementsControls,
  ReferenceRow,
} from '@/props/characters/library-elements.props';
import { REFERENCES_QUERY_KEY } from './use-references-list';

function createElementsService(token: string): LibraryElementsService {
  return LibraryElementsService.getInstance(token);
}

/** Saves and removes the active brand's locations, styles and props (#7374). */
export function useLibraryElements(): LibraryElementsControls {
  const translate = useTranslations('pages.library.references.elements');
  const queryClient = useQueryClient();
  const getService = useAuthedService(createElementsService);
  const notifications = useMemo(() => NotificationsService.getInstance(), []);
  const [isBusy, setIsBusy] = useState(false);
  const isBusyRef = useRef(false);

  const run = useCallback(
    async (
      work: (service: LibraryElementsService) => Promise<unknown>,
      failureKey: 'createFailed' | 'removeFailed' | 'updateFailed',
    ): Promise<boolean> => {
      if (isBusyRef.current) {
        return false;
      }
      isBusyRef.current = true;
      setIsBusy(true);
      try {
        await work(await getService());
        await queryClient.invalidateQueries({
          queryKey: [REFERENCES_QUERY_KEY],
        });
        return true;
      } catch (error: unknown) {
        logger.error('Failed to change a library element', error);
        notifications.error(translate(`errors.${failureKey}`));
        return false;
      } finally {
        isBusyRef.current = false;
        setIsBusy(false);
      }
    },
    [getService, notifications, queryClient, translate],
  );

  const create = useCallback(
    (input: CreateLibraryElementInput) =>
      run((service) => service.post(input), 'createFailed'),
    [run],
  );
  const update = useCallback(
    (id: string, input: UpdateLibraryElementInput) =>
      run((service) => service.patch(id, input), 'updateFailed'),
    [run],
  );
  const remove = useCallback(
    async (element: ReferenceRow) => {
      const isRemoved = await run(
        (service) => service.removeElement(element.id),
        'removeFailed',
      );
      if (isRemoved) {
        notifications.success(translate('removed', { name: element.label }));
      }
      return isRemoved;
    },
    [notifications, run, translate],
  );

  return { create, isBusy, remove, update };
}
