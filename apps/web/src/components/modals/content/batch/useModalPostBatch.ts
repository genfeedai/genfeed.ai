import {
  type MultiPostSchema,
  multiPostSchema,
} from '@genfeedai/client/schemas';
import { useBrand } from '@genfeedai/contexts/user/brand-context/brand-context';
import {
  CredentialPlatform,
  formatPlatformLabel,
  IngredientCategory,
  ModalEnum,
  PostVisibility,
} from '@genfeedai/contracts';
import type { CreatePostRequest } from '@genfeedai/contracts/api-types';
import { resolveChannelTargetSettings } from '@genfeedai/contracts/api-types/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import type {
  ICredential,
  IIngredient,
  IOrganizationSetting,
  IPostPlatformConfig,
} from '@genfeedai/contracts/interfaces';
import type { PlatformSubmissionStatus } from '@genfeedai/contracts/interfaces/modals/platform-submission-status.interface';
import {
  fromDateTimeLocalInput,
  getBrowserTimezone,
} from '@genfeedai/helpers/formatting/timezone/timezone.helper';
import { closeModal } from '@genfeedai/helpers/ui/modal/modal.helper';
import { useAuthedQuery } from '@genfeedai/hooks/auth/use-authed-query/use-authed-query';
import { useAuthedService } from '@genfeedai/hooks/auth/use-authed-service/use-authed-service';
import { useSettingsHref } from '@genfeedai/hooks/navigation/use-settings-href';
import type {
  ModalPostBatchProps,
  ModalPostBatchView,
} from '@genfeedai/props/modals/modal.props';
import { PostsService } from '@genfeedai/services/content/posts.service';
import { logger } from '@genfeedai/services/core/logger.service';
import { NotificationsService } from '@genfeedai/services/core/notifications.service';
import { CredentialsService } from '@genfeedai/services/organization/credentials.service';
import { OrganizationsService } from '@genfeedai/services/organization/organizations.service';
import { ErrorHandler } from '@genfeedai/utils/error/error-handler.util';
import { standardSchemaResolver } from '@hookform/resolvers/standard-schema';
import { OAuthBrandRequiredError } from '@hooks/auth/use-platform-oauth-connect/oauth-brand-required.error';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { usePlatformOAuthConnect } from '@/hooks/auth/use-platform-oauth-connect/use-platform-oauth-connect';
import { useFocusFirstInput } from '@/hooks/ui/use-focus-first-input/use-focus-first-input';
import { useModalAutoOpen } from '@/hooks/ui/use-modal-auto-open/use-modal-auto-open';
import { useFormSubmitWithState } from '@/hooks/utils/use-form-submit/use-form-submit';
import {
  nextSchedulerInstant,
  resolvePublishingTimezone,
  syncPlatformConfigs,
} from './batch-platform-sync';
import {
  getAvailablePlatforms,
  resolveChannelDescription,
  resolveChannelLabel,
} from './batch-post.utils';

export function useModalPostBatch(props: ModalPostBatchProps) {
  const {
    ingredient,
    ingredients,
    credentials,
    onConfirm,
    onClose,
    isOpen,
    openKey,
  } = props;

  const { organizationId, refreshBrands } = useBrand();
  const settingsHref = useSettingsHref();
  const { push } = useRouter();
  const startOAuth = usePlatformOAuthConnect();
  const translate = useTranslations('ui.postBatch.channels');
  const [isConnecting, setIsConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const onConfirmRef = useRef(onConfirm);
  onConfirmRef.current = onConfirm;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const notificationsService = useMemo(
    () => NotificationsService.getInstance(),
    [],
  );

  const getPostsService = useAuthedService((token: string) =>
    PostsService.getInstance(token),
  );

  const getCredentialsService = useAuthedService((token: string) =>
    CredentialsService.getInstance(token),
  );

  const [isRefreshingTokens, setIsRefreshingTokens] = useState(false);
  const hasAttemptedRefreshRef = useRef(false);

  const isCredentialValid = useCallback(
    (credential: ICredential | undefined): boolean => {
      if (!credential?.isConnected) {
        return false;
      }

      const expiryValue = credential.accessTokenExpiry;
      // Meta system-user tokens can explicitly have no expiry. Missing or
      // malformed expiry metadata on other connections still needs recovery.
      if (
        credential.platform === CredentialPlatform.INSTAGRAM &&
        expiryValue === null
      ) {
        return true;
      }
      if (!expiryValue) {
        return false;
      }

      const expiryDate = new Date(expiryValue);
      if (Number.isNaN(expiryDate.getTime())) {
        return false;
      }

      return expiryDate.getTime() > Date.now() + 60_000;
    },
    [],
  );

  const [view, setView] = useState<ModalPostBatchView>('compose');
  const [platformConfigs, setPlatformConfigs] = useState<IPostPlatformConfig[]>(
    [],
  );
  const platformConfigsRef = useRef(platformConfigs);
  platformConfigsRef.current = platformConfigs;
  const hasInitializedDate = useRef(false);
  const hasUserEditedPlatforms = useRef(false);
  const hasUserEditedSchedule = useRef(false);
  const platformInitKeyRef = useRef<string | null>(null);
  const isPublishingRef = useRef(false);
  const [platformStatuses, setPlatformStatuses] = useState<
    PlatformSubmissionStatus[]
  >([]);

  const activeIngredients = useMemo(
    () => ingredients || (ingredient ? [ingredient] : []),
    [ingredients, ingredient],
  );

  // Read once there is something to post; a reopened modal schedules in the
  // cached timezone straight away and refreshes it in the background.
  const settingsQuery = useAuthedQuery<
    OrganizationsService,
    IOrganizationSetting
  >({
    enabled: Boolean(organizationId) && activeIngredients.length > 0,
    queryFn: async (service) => {
      const url = `GET /organizations/${organizationId}/settings`;
      try {
        const organizationSettings = await service.getSettings(organizationId);
        logger.info(`${url} success`, organizationSettings);
        return organizationSettings;
      } catch (err) {
        logger.error(`${url} failed`, err);
        throw err;
      }
    },
    queryKey: ['organization-settings', organizationId],
    service: (token: string) => OrganizationsService.getInstance(token),
  });
  const settings = settingsQuery.data;

  const [globalScheduledDate, setGlobalScheduledDate] = useState<Date | null>(
    null,
  );
  const scheduleTimezone = useMemo(
    () => resolvePublishingTimezone(settings?.timezone, getBrowserTimezone()),
    [settings?.timezone],
  );

  const credentialsLoadedRef = useRef(false);

  const getMinDateTime = useCallback(
    () => nextSchedulerInstant(new Date(), scheduleTimezone),
    [scheduleTimezone],
  );

  const setScheduledDate = useCallback((date: Date | null) => {
    hasUserEditedSchedule.current = true;
    setGlobalScheduledDate(date);
  }, []);

  const isCarousel = activeIngredients.length > 1;

  useModalAutoOpen(ModalEnum.POST_BATCH, {
    isOpen:
      isOpen ?? Boolean(ingredient || (ingredients && ingredients.length > 0)),
    openKey,
  });

  const form = useForm<MultiPostSchema>({
    defaultValues: {
      globalDescription: '',
      globalLabel: '',
      platforms: [],
      scheduledDate: '',
      visibility: PostVisibility.UNLISTED,
    },
    resolver: standardSchemaResolver(multiPostSchema),
  });

  const closeModalPost = useCallback(() => {
    closeModal(ModalEnum.POST_BATCH);

    form.reset();
    hasInitializedDate.current = false;
    hasUserEditedPlatforms.current = false;
    hasUserEditedSchedule.current = false;
    platformInitKeyRef.current = null;
    isPublishingRef.current = false;
    credentialsLoadedRef.current = false;
    hasAttemptedRefreshRef.current = false;

    setPlatformConfigs([]);
    setGlobalScheduledDate(null);
    setView('compose');
    setError(null);
    setPlatformStatuses([]);

    onConfirmRef.current?.();
    onCloseRef.current?.();
  }, [form]);

  const connectChannel = async (config: IPostPlatformConfig) => {
    setError(null);
    setIsConnecting(true);
    try {
      await startOAuth(
        config.platform,
        config.credentialId ? { credentialId: config.credentialId } : undefined,
      );
    } catch (error) {
      if (error instanceof OAuthBrandRequiredError) {
        closeModalPost();
        push(settingsHref(APP_ROUTES.SETTINGS.BRANDS));
        return;
      }
      setError(
        translate('connectError', {
          platform: formatPlatformLabel(config.platform) ?? config.platform,
        }),
      );
    } finally {
      setIsConnecting(false);
    }
  };

  const handleSubmit = useCallback(async () => {
    if (view !== 'compose' || isPublishingRef.current) {
      return;
    }

    setError(null);

    if (!activeIngredients || activeIngredients.length === 0) {
      return setError(
        'At least one ingredient is required to schedule a publication',
      );
    }

    if (!credentialsLoadedRef.current) {
      return setError(
        'Credentials are still loading. Please wait a moment and try again.',
      );
    }

    if (!credentials || credentials.length === 0) {
      return setError(
        'No credentials available. Please connect your social media accounts first.',
      );
    }

    const invalidEnabledPlatforms = platformConfigs.filter((config) => {
      if (
        !config.enabled ||
        !config.credentialId ||
        config.credentialId.trim() === ''
      ) {
        return false;
      }

      const credential = credentials.find(
        (item) => item.id === config.credentialId,
      );

      return !isCredentialValid(credential);
    });

    if (invalidEnabledPlatforms.length > 0) {
      return setError(
        'One or more connected accounts need to be reconnected before publishing.',
      );
    }

    const enabledPlatforms = platformConfigs.filter((config) => {
      if (
        !config.enabled ||
        !config.credentialId ||
        config.credentialId.trim() === ''
      ) {
        return false;
      }

      const credential = credentials.find(
        (item) => item.id === config.credentialId,
      );

      return isCredentialValid(credential);
    });

    if (enabledPlatforms.length === 0) {
      return setError(
        'Please select at least one platform with valid credentials',
      );
    }

    const shouldConfirmInstagram = enabledPlatforms.some(
      (config) => config.platform === CredentialPlatform.INSTAGRAM,
    );

    // A channel without its own title or caption carries the shared ones.
    const globalTitle = form.getValues('globalLabel') ?? '';
    const globalDesc = form.getValues('globalDescription') ?? '';

    if (shouldConfirmInstagram) {
      const shouldContinue = window.confirm(
        'This will schedule posts for Instagram. Continue?',
      );

      if (!shouldContinue) {
        return;
      }
    }

    const initialStatuses: PlatformSubmissionStatus[] = enabledPlatforms.map(
      (config) => ({
        credentialId: config.credentialId,
        handle: config.handle,
        platform: config.platform as CredentialPlatform,
        status: 'pending' as const,
      }),
    );

    setPlatformStatuses(initialStatuses);
    setView('results');
    isPublishingRef.current = true;

    const url = 'POST /publishing';
    try {
      const service = await getPostsService();

      let successCount = 0;
      let failureCount = 0;

      for (const config of enabledPlatforms) {
        setPlatformStatuses((prev) =>
          prev.map((status) =>
            status.credentialId === config.credentialId
              ? { ...status, status: 'submitting' as const }
              : status,
          ),
        );

        try {
          const customScheduledDate =
            config.overrideSchedule && config.customScheduledDate
              ? fromDateTimeLocalInput(
                  config.customScheduledDate,
                  scheduleTimezone,
                )
              : undefined;

          if (customScheduledDate === null) {
            throw new Error('Choose a valid schedule time');
          }

          const scheduledDate =
            customScheduledDate ??
            (globalScheduledDate ?? new Date()).toISOString();

          const body = {
            category: config.category,
            credentialId: config.credentialId,
            description: resolveChannelDescription(config, globalDesc),
            ingredients: activeIngredients.map((ing: IIngredient) => ing.id),
            isShareToFeedSelected: config.isShareToFeedSelected,
            label: resolveChannelLabel(config, globalTitle),
            scheduledDate,
            ...(config.platform === CredentialPlatform.YOUTUBE
              ? {
                  targetSettings: {
                    ...(config.isMadeForKids === undefined
                      ? {}
                      : { madeForKids: config.isMadeForKids }),
                    privacyStatus: config.visibility,
                  },
                }
              : {}),
            ...(config.isStory
              ? {
                  targetSettings: resolveChannelTargetSettings(
                    config.platform,
                    { placement: 'story' },
                  ),
                }
              : config.reelAudio || config.trialReel
                ? {
                    targetSettings: resolveChannelTargetSettings(
                      config.platform,
                      {
                        // Music and a Trial Reel are valid only on the
                        // reel-only placement.
                        placement: 'reel',
                        ...(config.reelAudio
                          ? {
                              audioId: config.reelAudio.audioId,
                              audioVolume: config.reelAudio.audioVolume,
                              videoVolume: config.reelAudio.videoVolume,
                            }
                          : {}),
                        ...(config.trialReel
                          ? { trialReel: config.trialReel }
                          : {}),
                      },
                    ),
                  }
                : {}),
            targetExecutionState: config.targetExecutionState,
            timezone: scheduleTimezone,
            visibility: config.visibility,
          } as CreatePostRequest;

          await service.post(body);

          setPlatformStatuses((prev) =>
            prev.map((status) =>
              status.credentialId === config.credentialId
                ? { ...status, status: 'completed' as const }
                : status,
            ),
          );

          successCount++;
        } catch (err) {
          const errorDetails = ErrorHandler.extractErrorDetails(err);

          setPlatformStatuses((prev) =>
            prev.map((status) =>
              status.credentialId === config.credentialId
                ? {
                    ...status,
                    error: errorDetails.message || 'Failed to schedule',
                    status: 'failed' as const,
                  }
                : status,
            ),
          );

          failureCount++;
          logger.error(
            `${url} failed for ${config.platform}`,
            errorDetails.message,
          );
        }
      }

      if (successCount > 0) {
        notificationsService.success(
          `Scheduled for ${successCount} platform${successCount !== 1 ? 's' : ''}${
            failureCount > 0 ? ` (${failureCount} failed)` : ''
          }`,
        );
      }

      logger.info(
        `${url} completed: ${successCount} success, ${failureCount} failed`,
      );
    } catch (err) {
      logger.error(`${url} failed`, err);

      const errorDetails = ErrorHandler.extractErrorDetails(err);

      let errorMessage =
        errorDetails.message || 'Failed to schedule publication';

      if (
        errorDetails.validationErrors &&
        errorDetails.validationErrors.length > 0
      ) {
        const validationMessages = errorDetails.validationErrors
          .map((e) => `${e.field}: ${e.message}`)
          .join(', ');
        errorMessage = `Validation failed: ${validationMessages}`;
      }

      setError(errorMessage);
    } finally {
      isPublishingRef.current = false;
    }
  }, [
    activeIngredients,
    credentials,
    form,
    getPostsService,
    globalScheduledDate,
    isCredentialValid,
    notificationsService,
    platformConfigs,
    scheduleTimezone,
    view,
  ]);

  const formRef = useFocusFirstInput<HTMLFormElement>();
  const submitHandler = useCallback(async () => {
    await form.handleSubmit(handleSubmit)();
  }, [form, handleSubmit]);

  const { isSubmitting, onSubmit } = useFormSubmitWithState(submitHandler);

  // use-effect-audit: ignore resets the scheduled date when the minimum schedulable time moves
  useEffect(() => {
    if (!hasInitializedDate.current || hasUserEditedSchedule.current) {
      return;
    }

    setGlobalScheduledDate(getMinDateTime());
  }, [getMinDateTime]);

  // Initialize platform configs once per ingredient set. Credential refreshes
  // update validity without rebuilding audience or enabled choices.
  // use-effect-audit: ignore initializes platform configs once per ingredient set from loaded credentials
  useEffect(() => {
    if (!activeIngredients || activeIngredients.length === 0) {
      platformInitKeyRef.current = null;
      hasUserEditedPlatforms.current = false;
      startTransition(() => {
        setPlatformConfigs([]);
        setGlobalScheduledDate(null);
        hasInitializedDate.current = false;
        hasUserEditedSchedule.current = false;
      });
      return;
    }

    credentialsLoadedRef.current = true;

    const ingredientKey = activeIngredients.map((item) => item.id).join(',');
    const isNewSession = platformInitKeyRef.current !== ingredientKey;
    if (isNewSession) {
      hasUserEditedPlatforms.current = false;
      platformInitKeyRef.current = ingredientKey;
    }

    const firstIngredient = activeIngredients[0];
    const isImage = firstIngredient.category === IngredientCategory.IMAGE;
    const availablePlatforms = getAvailablePlatforms(
      firstIngredient.category,
      isCarousel,
    );
    const snapshots = (credentials ?? [])
      .filter((credential) => credential.isConnected)
      .map((credential) => ({
        externalHandle: credential.externalHandle,
        id: credential.id,
        isValid: isCredentialValid(credential),
        platform: credential.platform,
      }));
    const configs = syncPlatformConfigs({
      credentials: snapshots,
      hasUserEdited: !isNewSession && hasUserEditedPlatforms.current,
      isImage,
      platforms: availablePlatforms,
      previous: platformConfigsRef.current,
    });

    startTransition(() => {
      platformConfigsRef.current = configs;
      setPlatformConfigs(configs);
      form.setValue('platforms', configs);
      if (!hasInitializedDate.current) {
        setGlobalScheduledDate(getMinDateTime());
        hasInitializedDate.current = true;
      }
    });
  }, [
    activeIngredients,
    credentials,
    form,
    getMinDateTime,
    isCarousel,
    isCredentialValid,
  ]);

  // Auto-refresh expired tokens when modal opens
  // use-effect-audit: ignore refreshes expired platform credentials once when the modal opens
  useEffect(() => {
    if (
      !credentials ||
      credentials.length === 0 ||
      !ingredient ||
      hasAttemptedRefreshRef.current ||
      isRefreshingTokens
    ) {
      return;
    }

    // Only channels offered here: every one of them has a token to refresh,
    // unlike the Genfeed profile or an account connected with a key.
    const offeredPlatforms = getAvailablePlatforms(
      ingredient.category,
      isCarousel,
    );
    const expiredCredentials = credentials.filter(
      (cred) =>
        cred.isConnected &&
        offeredPlatforms.includes(cred.platform) &&
        !isCredentialValid(cred),
    );

    if (expiredCredentials.length === 0) {
      return;
    }

    hasAttemptedRefreshRef.current = true;
    setIsRefreshingTokens(true);

    const refreshAll = async () => {
      try {
        const service = await getCredentialsService();
        let refreshedCount = 0;

        await Promise.allSettled(
          expiredCredentials.map(async (cred) => {
            try {
              await service.refreshCredential(cred.id);
              refreshedCount++;
            } catch (err) {
              logger.error(
                `Failed to refresh credential ${cred.platform}`,
                err,
              );
            }
          }),
        );

        if (refreshedCount > 0) {
          await refreshBrands();
        }
      } catch (err) {
        logger.error('Failed to refresh expired credentials', err);
      } finally {
        setIsRefreshingTokens(false);
      }
    };

    void refreshAll();
  }, [
    credentials,
    ingredient,
    isCarousel,
    isCredentialValid,
    isRefreshingTokens,
    getCredentialsService,
    refreshBrands,
  ]);

  const togglePlatform = (credentialId: string) => {
    hasUserEditedPlatforms.current = true;
    setPlatformConfigs((prev) =>
      prev.map((config) =>
        config.credentialId === credentialId
          ? config.isCredentialValid === false
            ? config
            : { ...config, enabled: !config.enabled }
          : config,
      ),
    );
  };

  const applyEnabledCredentialIds = (credentialIds: string[]) => {
    hasUserEditedPlatforms.current = true;
    const selected = new Set(credentialIds);
    setPlatformConfigs((prev) =>
      prev.map((config) => ({
        ...config,
        enabled:
          selected.has(config.credentialId) &&
          config.isCredentialValid !== false,
      })),
    );
  };

  const updatePlatformConfig = (
    credentialId: string,
    updates: Partial<IPostPlatformConfig>,
  ) => {
    hasUserEditedPlatforms.current = true;
    setPlatformConfigs((prev) =>
      prev.map((config) =>
        config.credentialId === credentialId
          ? { ...config, ...updates }
          : config,
      ),
    );
  };

  const globalDescription = useWatch({
    control: form.control,
    name: 'globalDescription',
  });
  const globalLabel = useWatch({
    control: form.control,
    name: 'globalLabel',
  });

  const areAllPlatformsValid = useMemo(() => {
    const enabledPlatforms = platformConfigs.filter(
      (config) =>
        config.enabled &&
        config.credentialId &&
        config.credentialId.trim() !== '' &&
        config.isCredentialValid !== false,
    );

    if (enabledPlatforms.length === 0) {
      return false;
    }

    return enabledPlatforms.every((config) => {
      const isTwitter = config.platform === CredentialPlatform.TWITTER;
      const hasTitle =
        isTwitter || !!resolveChannelLabel(config, globalLabel).trim();
      const hasDescription = !!resolveChannelDescription(
        config,
        globalDescription,
      ).trim();
      const hasSchedule =
        !config.overrideSchedule ||
        (config.overrideSchedule && !!config.customScheduledDate);

      return hasTitle && hasDescription && hasSchedule;
    });
  }, [globalDescription, globalLabel, platformConfigs]);

  const isFormValid = !!globalScheduledDate && areAllPlatformsValid;

  return {
    form,
    formRef,
    onSubmit,
    isSubmitting,
    view,
    platformConfigs,
    applyEnabledCredentialIds,
    togglePlatform,
    updatePlatformConfig,
    globalScheduledDate,
    setGlobalScheduledDate: setScheduledDate,
    getMinDateTime,
    scheduleTimezone,
    settings,
    activeIngredients,
    isCarousel,
    isFormValid,
    globalDescription: globalDescription ?? '',
    globalLabel: globalLabel ?? '',
    error,
    setError,
    closeModalPost,
    connectChannel,
    isConnecting,
    platformStatuses,
    isRefreshingTokens,
  };
}
