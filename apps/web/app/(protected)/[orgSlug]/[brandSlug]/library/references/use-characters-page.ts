import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  IngredientStatus,
  isPersonaHandle,
  MemberRole,
  normalizePersonaHandle,
  PageScope,
  PersonaAvailabilityMode,
  QualityTier,
} from '@genfeedai/contracts';
import type {
  BrandCharacterListItem,
  CharacterReferenceItem,
  IImage,
  IPaginatedResponse,
} from '@genfeedai/contracts/interfaces';
import { CHARACTERS_CHANGED_EVENT } from '@genfeedai/helpers/content/character-mention.util';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useSocketManager } from '@hooks/utils/use-socket-manager/use-socket-manager';
import { PersonasService } from '@services/content/personas.service';
import { EnvironmentService } from '@services/core/environment.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { createMediaHandler } from '@services/core/socket-manager.service';
import { ImagesService } from '@services/ingredients/images.service';
import { useQueryClient } from '@tanstack/react-query';
import { resolvePendingIds } from '@utils/network/generation.util';
import { useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { useUserRole } from '@/hooks/auth/use-user-role/use-user-role';
import type {
  CharacterAvailabilityDraft,
  CharactersPageState,
} from '@/props/characters/characters-page.props';
import { canBrandManageCharacter } from './character-brand-context';
import {
  characterSheetWizardReducer,
  INITIAL_CHARACTER_SHEET_WIZARD,
} from './character-sheet-wizard';
import { REFERENCES_QUERY_KEY } from './use-references-list';

function resolveCharacterImageUrl(id: string): string {
  return `${EnvironmentService.ingredientsEndpoint}/images/${id}`;
}

function createPersonasService(token: string): PersonasService {
  return PersonasService.getInstance(token);
}

const OWNING_BRAND_ONLY: CharacterAvailabilityDraft = {
  brandIds: [],
  mode: PersonaAvailabilityMode.OWNING_BRAND,
};

function parseOptionalSeed(value: string): number | undefined {
  const trimmed = value.trim();
  if (!trimmed) {
    return undefined;
  }
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

/** Creating, sharing and moving characters; the list is `useReferencesList`. */
export function useCharactersPage(
  scope: PageScope.BRAND | PageScope.ORGANIZATION = PageScope.BRAND,
): CharactersPageState {
  const isOrganizationScope = scope === PageScope.ORGANIZATION;
  const translate = useTranslations('common.settings.characters');
  const { brandId, brands } = useBrand();
  const queryClient = useQueryClient();
  const role = useUserRole();
  const canManageSharing =
    role === MemberRole.OWNER || role === MemberRole.ADMIN;
  // The organization page lists every brand's characters, but the API acts as
  // the selected brand: manage only what that brand owns or was given.
  const canManageCharacter = useCallback(
    (character: BrandCharacterListItem) =>
      isOrganizationScope
        ? canBrandManageCharacter(character, brandId)
        : !character.isGranted,
    [brandId, isOrganizationScope],
  );
  const brandOptions = useMemo(
    () => brands.map(({ id, label, logoUrl }) => ({ id, label, logoUrl })),
    [brands],
  );
  const { subscribe } = useSocketManager();
  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );

  const getPersonasService = useAuthedService(createPersonasService);
  const getImagesService = useAuthedService((token: string) =>
    ImagesService.getInstance(token),
  );

  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [isNonHumanoid, setIsNonHumanoid] = useState(false);
  const [seed, setSeed] = useState('');
  const [wizard, dispatchWizard] = useReducer(
    characterSheetWizardReducer,
    INITIAL_CHARACTER_SHEET_WIZARD,
  );
  const { candidate, isCreating, isGenerating, step } = wizard;
  const [label, setLabel] = useState('');
  const [handle, setHandle] = useState('');
  const [availability, setAvailability] =
    useState<CharacterAvailabilityDraft>(OWNING_BRAND_ONLY);
  const [availabilityCharacter, setAvailabilityCharacter] =
    useState<BrandCharacterListItem | null>(null);
  const [availabilityDraft, setAvailabilityDraft] =
    useState<CharacterAvailabilityDraft>(OWNING_BRAND_ONLY);
  const [isSavingAvailability, setIsSavingAvailability] = useState(false);
  const [isMovingOwnership, setIsMovingOwnership] = useState(false);
  const unsubscribeRef = useRef<(() => void) | null>(null);

  const cleanupSocket = useCallback(() => {
    unsubscribeRef.current?.();
    unsubscribeRef.current = null;
  }, []);

  // use-effect-audit: ignore subscribes to an external event source
  useEffect(() => {
    return () => cleanupSocket();
  }, [cleanupSocket]);

  // A save can change any brand's list (sharing, ownership moves), so every
  // cached references page re-reads; the visible one before this resolves.
  const refreshCharacters = useCallback(() => {
    window.dispatchEvent(new Event(CHARACTERS_CHANGED_EVENT));
    return queryClient.invalidateQueries({ queryKey: [REFERENCES_QUERY_KEY] });
  }, [queryClient]);

  const waitForCandidate = useCallback(
    (pendingId: string) => {
      cleanupSocket();
      const topic = `/images/${pendingId}`;
      const handler = createMediaHandler(
        async (result) => {
          const resolvedId =
            typeof result === 'string'
              ? result
              : typeof result === 'object' &&
                  result &&
                  'id' in result &&
                  typeof result.id === 'string'
                ? result.id
                : pendingId;
          dispatchWizard({
            candidate: {
              id: resolvedId,
              url: resolveCharacterImageUrl(resolvedId),
            },
            type: 'generate_succeeded',
          });
          cleanupSocket();
        },
        (errorMessage: string) => {
          dispatchWizard({ type: 'generate_failed' });
          notificationsService.error(
            errorMessage || translate('errors.generateFailed'),
          );
          cleanupSocket();
        },
      );
      unsubscribeRef.current = subscribe(topic, handler);
    },
    [cleanupSocket, notificationsService, subscribe, translate],
  );

  const generateSheet = useCallback(async () => {
    const trimmed = description.trim();
    if (!brandId || !trimmed || isGenerating) {
      return;
    }

    dispatchWizard({ type: 'generate_started' });
    cleanupSocket();

    try {
      const [personasService, imagesService] = await Promise.all([
        getPersonasService(),
        getImagesService(),
      ]);
      const composed = await personasService.composeSheetPrompt({
        description: trimmed,
        isNonHumanoid,
      });
      const created = await imagesService.post({
        autoSelectModel: true,
        brand: brandId,
        brandingMode: 'off',
        height: 1024,
        isBrandingEnabled: false,
        outputs: 1,
        quality: QualityTier.BASIC,
        seed: parseOptionalSeed(seed),
        text: composed.prompt,
        width: 1024,
      } as unknown as Partial<IImage>);
      const pendingId = resolvePendingIds(created)[0];
      if (!pendingId) {
        throw new Error('Missing generated sheet id');
      }

      const status =
        created && typeof created === 'object' && 'status' in created
          ? String((created as { status?: string }).status)
          : '';
      const immediateUrl =
        created && typeof created === 'object'
          ? ((created as { url?: string; ingredientUrl?: string }).url ??
            (created as { ingredientUrl?: string }).ingredientUrl)
          : undefined;

      if (immediateUrl && status === IngredientStatus.GENERATED) {
        dispatchWizard({
          candidate: { id: pendingId, url: immediateUrl },
          type: 'generate_succeeded',
        });
        return;
      }

      waitForCandidate(pendingId);
    } catch (error: unknown) {
      logger.error('Failed to generate character sheet', error);
      dispatchWizard({ type: 'generate_failed' });
      notificationsService.error(translate('errors.generateFailed'));
    }
  }, [
    brandId,
    cleanupSocket,
    description,
    getImagesService,
    getPersonasService,
    isGenerating,
    isNonHumanoid,
    notificationsService,
    seed,
    translate,
    waitForCandidate,
  ]);

  const discardCandidate = useCallback(() => {
    cleanupSocket();
    dispatchWizard({ type: 'discarded' });
    setLabel('');
    setHandle('');
    setAvailability(OWNING_BRAND_ONLY);
  }, [cleanupSocket]);

  const approveCandidate = useCallback(() => {
    dispatchWizard({ type: 'approved' });
  }, []);

  const createCharacter = useCallback(async () => {
    if (!candidate || isCreating) {
      return;
    }
    const nextLabel = label.trim();
    const nextHandle = normalizePersonaHandle(handle);
    if (!nextLabel || !nextHandle) {
      notificationsService.error(translate('errors.missingName'));
      return;
    }
    if (!isPersonaHandle(nextHandle)) {
      notificationsService.error(translate('errors.invalidHandle'));
      return;
    }

    dispatchWizard({ type: 'create_started' });
    try {
      const service = await getPersonasService();
      await service.createFromSheet({
        assetId: candidate.id,
        ...(canManageSharing &&
        availability.mode !== PersonaAvailabilityMode.OWNING_BRAND
          ? {
              availability: {
                brandIds: availability.brandIds,
                mode: availability.mode,
              },
            }
          : {}),
        handle: nextHandle,
        label: nextLabel,
      });
      notificationsService.success(translate('success'));
      discardCandidate();
      setDescription('');
      setIsNonHumanoid(false);
      setSeed('');
      setIsCreateDialogOpen(false);
      await refreshCharacters();
    } catch (error: unknown) {
      logger.error('Failed to create character from sheet', error);
      notificationsService.error(translate('errors.approveFailed'));
    } finally {
      dispatchWizard({ type: 'create_settled' });
    }
  }, [
    availability,
    candidate,
    canManageSharing,
    discardCandidate,
    getPersonasService,
    handle,
    isCreating,
    label,
    notificationsService,
    refreshCharacters,
    translate,
  ]);

  const openAvailability = useCallback((character: BrandCharacterListItem) => {
    setAvailabilityCharacter(character);
    setAvailabilityDraft({
      brandIds: character.availableBrandIds ?? [],
      mode: character.availabilityMode ?? PersonaAvailabilityMode.OWNING_BRAND,
    });
  }, []);

  const closeAvailability = useCallback(() => {
    setAvailabilityCharacter(null);
  }, []);

  const saveAvailability = useCallback(async () => {
    if (!availabilityCharacter || isSavingAvailability) {
      return;
    }
    setIsSavingAvailability(true);
    try {
      const service = await getPersonasService();
      await service.updateAvailability(availabilityCharacter.id, {
        brandIds: availabilityDraft.brandIds,
        mode: availabilityDraft.mode,
      });
      notificationsService.success(translate('availability.success'));
      setAvailabilityCharacter(null);
      await refreshCharacters();
    } catch (error: unknown) {
      logger.error('Failed to update character availability', error);
      notificationsService.error(translate('availability.error'));
    } finally {
      setIsSavingAvailability(false);
    }
  }, [
    availabilityCharacter,
    availabilityDraft,
    getPersonasService,
    isSavingAvailability,
    notificationsService,
    refreshCharacters,
    translate,
  ]);

  const moveOwnership = useCallback(
    async (targetBrandId: string) => {
      if (!availabilityCharacter || isMovingOwnership) {
        return;
      }
      setIsMovingOwnership(true);
      try {
        const service = await getPersonasService();
        await service.moveOwnership(availabilityCharacter.id, targetBrandId);
        notificationsService.success(translate('ownership.success'));
        setAvailabilityCharacter(null);
        await refreshCharacters();
      } catch (error: unknown) {
        logger.error('Failed to move character ownership', error);
        notificationsService.error(translate('ownership.error'));
      } finally {
        setIsMovingOwnership(false);
      }
    },
    [
      availabilityCharacter,
      getPersonasService,
      isMovingOwnership,
      notificationsService,
      refreshCharacters,
      translate,
    ],
  );

  const applyReferences = useCallback(
    (characterId: string, references: CharacterReferenceItem[]) => {
      const referenceIngredientIds = [...references]
        .sort((first, second) => first.position - second.position)
        .map((reference) => reference.ingredientId);
      queryClient.setQueriesData<IPaginatedResponse<BrandCharacterListItem>>(
        { queryKey: [REFERENCES_QUERY_KEY] },
        (current) =>
          current
            ? {
                ...current,
                items: current.items.map((character) =>
                  character.id === characterId
                    ? {
                        ...character,
                        avatarIngredientId: referenceIngredientIds[0] ?? null,
                        referenceIngredientIds,
                      }
                    : character,
                ),
              }
            : current,
      );
      window.dispatchEvent(new Event(CHARACTERS_CHANGED_EVENT));
    },
    [queryClient],
  );

  const openCreateDialog = useCallback(() => {
    setIsCreateDialogOpen(true);
  }, []);

  const handleDialogOpenChange = useCallback(
    (isOpen: boolean) => {
      setIsCreateDialogOpen(isOpen);
      if (!isOpen) {
        discardCandidate();
        setDescription('');
        setIsNonHumanoid(false);
        setSeed('');
      }
    },
    [discardCandidate],
  );

  return {
    approve: {
      availability,
      handle,
      label,
      setAvailability,
      setHandle,
      setLabel,
    },
    applyReferences,
    approveCandidate,
    availabilityControls: {
      character: availabilityCharacter,
      close: closeAvailability,
      draft: availabilityDraft,
      isMoving: isMovingOwnership,
      isSaving: isSavingAvailability,
      moveOwnership,
      open: openAvailability,
      save: saveAvailability,
      setDraft: setAvailabilityDraft,
    },
    brandId,
    brands: brandOptions,
    candidate,
    canManageCharacter,
    canManageSharing,
    create: {
      description,
      isNonHumanoid,
      seed,
      setDescription,
      setIsNonHumanoid,
      setSeed,
    },
    createCharacter,
    discardCandidate,
    generateSheet,
    isCreateDialogOpen,
    isCreating,
    isGenerating,
    openCreateDialog,
    refreshCharacters,
    setIsCreateDialogOpen: handleDialogOpenChange,
    step,
  };
}
