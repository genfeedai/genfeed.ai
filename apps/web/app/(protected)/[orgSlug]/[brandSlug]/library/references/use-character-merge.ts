import { useBrand } from '@contexts/user/brand-context/brand-context';
import type {
  BrandCharacterListItem,
  CharacterMergePreview,
} from '@genfeedai/contracts/interfaces';
import { ErrorHandler } from '@genfeedai/utils/error/error-handler.util';
import { useAuthedQuery } from '@hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { PersonasService } from '@services/content/personas.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import type {
  CharacterMergeControls,
  UseCharacterMergeOptions,
} from '@/props/characters/characters-page.props';

function createPersonasService(token: string): PersonasService {
  return PersonasService.getInstance(token);
}

/** The characters this one can become part of, and what merging would do. */
export function useCharacterMerge({
  canMergeInto,
  character,
  isOrganizationScope,
  onMerged,
}: UseCharacterMergeOptions): CharacterMergeControls {
  const translate = useTranslations('common.settings.characters.merge');
  const { brandId, organizationId } = useBrand();
  const getPersonasService = useAuthedService(createPersonasService);
  const [keptId, setKeptId] = useState<string | null>(null);
  const [isMerging, setIsMerging] = useState(false);

  const targetsQuery = useAuthedQuery<
    PersonasService,
    BrandCharacterListItem[]
  >({
    queryFn: (service, signal) =>
      service.listAllCharacters({ allBrands: isOrganizationScope, signal }),
    queryKey: [
      'character-merge-targets',
      organizationId || null,
      isOrganizationScope ? 'organization' : brandId || null,
    ],
    service: createPersonasService,
    staleTime: 0,
  });
  const targets = useMemo(
    () =>
      (targetsQuery.data ?? []).filter(
        (target) => target.id !== character.id && canMergeInto(target),
      ),
    [canMergeInto, character.id, targetsQuery.data],
  );
  const kept = targets.find((target) => target.id === keptId);

  const previewQuery = useAuthedQuery<PersonasService, CharacterMergePreview>({
    enabled: Boolean(keptId),
    queryFn: (service, signal) =>
      service.previewMerge(keptId ?? '', character.id, signal),
    queryKey: ['character-merge-preview', keptId, character.id],
    retry: false,
    service: createPersonasService,
    staleTime: 0,
  });

  const merge = async () => {
    if (!kept || isMerging) {
      return;
    }
    setIsMerging(true);
    try {
      const service = await getPersonasService();
      await service.mergeInto(kept.id, character.id);
      NotificationsService.getInstance().success(
        translate('success', { duplicate: character.label, name: kept.label }),
      );
      onMerged();
    } catch (error: unknown) {
      logger.error('Failed to merge characters', error);
      NotificationsService.getInstance().error(
        ErrorHandler.extractErrorDetails(error).message,
      );
      setIsMerging(false);
    }
  };

  return {
    choose: setKeptId,
    error: targetsQuery.error ?? previewQuery.error,
    isLoadingTargets: targetsQuery.isPending,
    isMerging,
    kept,
    merge,
    preview: previewQuery.isFetching ? undefined : previewQuery.data,
    targets,
  };
}
