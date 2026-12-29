'use client';

import { useIngredientsContext } from '@contexts/content/ingredients-context/ingredients-context';
import { useBrand } from '@contexts/user/brand-context/brand-context';
import { useUploadModal } from '@genfeedai/contexts/providers/global-modals/global-modals.hooks';
import { ButtonVariant, PageScope, VoiceProvider } from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import {
  buildDefaultVoiceRefFromVoice,
  type DefaultVoiceRef,
  matchesDefaultVoice,
} from '@helpers/voice/default-voice-ref.helper';
import { isSharedVoice } from '@helpers/voice/voice-brand.helper';
import { getVoiceName } from '@helpers/voice/voice-name.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useCollectionScope } from '@hooks/navigation/use-collection-scope/use-collection-scope';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import type { Voice } from '@models/ingredients/voice.model';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { VoiceCloneService } from '@services/ingredients/voice-clone.service';
import { VoicesService } from '@services/ingredients/voices.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import { BrandsService } from '@services/social/brands.service';
import AutoPagination from '@ui/navigation/pagination/auto-pagination/AutoPagination';
import { Alert, AlertActions, AlertDescription } from '@ui/primitives/alert';
import { Button } from '@ui/primitives/button';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useIsAppAvailable } from '@/components/shell/use-available-rail-apps';
import IngredientsLayout from '@/features/ingredients/layout/ingredients-layout';
import type { SelectedBrandState } from '@/features/library/props/library-voices-page.props';
import { useVoiceCatalog } from '@/features/library/voices/hooks/use-voice-catalog';
import { useCanManageOrganization } from '@/features/settings/access/use-can-manage-organization';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';
import ElevenLabsAccountVoicesDialog from './elevenlabs-account-voices-dialog';
import VoiceCatalogList from './voice-catalog-list';
import VoiceCreateCallout from './voice-create-callout';
import VoiceLibraryRowItem from './voice-library-row-item';
import VoiceLibrarySkeleton from './voice-library-skeleton';

const PAGE_SIZE = 12;

function isVoiceRemovable(voice: Voice): boolean {
  return (
    voice.isCloned === true ||
    voice.voiceSource === 'cloned' ||
    voice.voiceSource === 'imported'
  );
}

function LibraryVoicesContent({ scope }: { scope: PageScope }) {
  const notifications = NotificationsService.getInstance();
  const { filters, onRefresh, query } = useIngredientsContext();
  const pathname = usePathname();
  const { replace } = useRouter();
  const searchParams = useSearchParams();
  const searchParamsString = searchParams.toString();
  const { closeUpload, openUpload } = useUploadModal();
  const { href } = useOrgUrl();
  const settingsModalHref = useSettingsModalHref();
  const isAgentAvailable = useIsAppAvailable('agent');
  const translateAccountVoices = useTranslations('pages.library.accountVoices');
  const translateAsset = useTranslations('ui.assetLabel');
  const translateShare = useTranslations('pages.library.shareVoice');
  const translateTotal = useTranslations('ui.listTotals');
  const canManageOrganization = useCanManageOrganization();
  const { organizationId, refreshBrands, selectedBrand } = useBrand();
  const { brandId } = useCollectionScope();
  const selectedBrandState = selectedBrand as SelectedBrandState | undefined;
  const { refresh: refreshSettings, settings } = useOrganization();
  const orgDefaultVoiceRef = settings?.defaultVoiceRef as
    | DefaultVoiceRef
    | null
    | undefined;
  const currentPage = Number(searchParams.get('page')) || 1;

  const getVoiceCloneService = useAuthedService((token: string) =>
    VoiceCloneService.getInstance(token),
  );
  const getVoicesService = useAuthedService((token: string) =>
    VoicesService.getInstance(token),
  );
  const getBrandsService = useAuthedService((token: string) =>
    BrandsService.getInstance(token),
  );
  const getOrganizationsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );

  const [isSavingOrgDefault, setIsSavingOrgDefault] = useState(false);
  const [isSavingBrandDefault, setIsSavingBrandDefault] = useState(false);
  const [sharingVoiceId, setSharingVoiceId] = useState<string | null>(null);
  const [isAccountImportOpen, setIsAccountImportOpen] = useState(false);

  // The `?provider=` filter key is product language and may be lower-cased in a
  // shared link, while VoiceProvider mirrors the SCREAMING_SNAKE Prisma labels
  // the API filters on — match case-insensitively and send the enum member.
  const providerQuery = useMemo(() => {
    if (typeof query.provider !== 'string') {
      return undefined;
    }

    const normalized = query.provider.trim().toUpperCase();
    const match = Object.values(VoiceProvider).find(
      (provider) => provider === normalized,
    );

    return match ? [match] : undefined;
  }, [query.provider]);

  const statusQuery = useMemo(() => {
    if (Array.isArray(query.status)) {
      return query.status.length > 0 ? query.status : undefined;
    }

    return typeof query.status === 'string' && query.status.length > 0
      ? [query.status]
      : undefined;
  }, [query.status]);

  const searchQuery = useMemo(
    () =>
      typeof query.search === 'string' && query.search.length > 0
        ? query.search
        : undefined,
    [query.search],
  );

  const {
    error: voicesError,
    isLoading: isLoadingVoices,
    refresh: refreshVoices,
    voices,
    pageTotals,
  } = useVoiceCatalog({
    brandId:
      scope === PageScope.ORGANIZATION && typeof query.brand === 'string'
        ? query.brand || undefined
        : undefined,
    sort:
      query.sort === 'createdAt: 1' || query.sort === 'createdAt: -1'
        ? query.sort
        : undefined,
    isActive: true,
    isPaginated: true,
    limit: PAGE_SIZE,
    page: currentPage,
    providers: providerQuery,
    search: searchQuery,
    status: statusQuery,
  });

  const hasActiveFilters = useMemo(
    () =>
      Boolean(filters.brand) ||
      Boolean(filters.provider) ||
      Boolean(filters.search) ||
      Boolean(filters.sort) ||
      Boolean(filters.type) ||
      (Array.isArray(filters.status) && filters.status.length > 0),
    [
      filters.brand,
      filters.provider,
      filters.search,
      filters.sort,
      filters.status,
      filters.type,
    ],
  );

  const handleOpenCloneModal = useCallback(() => {
    openUpload({
      category: 'voice',
      isMultiple: false,
      maxFiles: 1,
      onComplete: () => {
        closeUpload();
        refreshVoices().catch((error) => {
          logger.error('Failed to refresh voices after clone', error);
        });
      },
    });
  }, [closeUpload, openUpload, refreshVoices]);

  const handleClearFilters = useCallback(() => {
    const params = new URLSearchParams(searchParamsString || '');
    params.delete('brand');
    params.delete('provider');
    params.delete('search');
    params.delete('sort');
    params.delete('type');
    params.delete('status');
    params.delete('page');
    const nextQuery = params.toString();

    replace(nextQuery ? `${pathname}?${nextQuery}` : pathname, {
      scroll: false,
    });
  }, [pathname, replace, searchParamsString]);

  // use-effect-audit: ignore registers the page refresh handler with the shell
  useEffect(() => {
    onRefresh?.(() => {
      refreshVoices().catch((error) => {
        logger.error('Failed to refresh voices', error);
      });
    });
  }, [onRefresh, refreshVoices]);

  const saveOrganizationDefault = useCallback(
    async (voice: Voice | null) => {
      if (!organizationId) {
        notifications.error('Organization context is unavailable');
        return;
      }

      setIsSavingOrgDefault(true);

      try {
        const service = await getOrganizationsService();
        const defaultVoiceRef = buildDefaultVoiceRefFromVoice(voice);

        await service.patchSettings(organizationId, {
          defaultVoiceId: voice?.id ?? null,
          defaultVoiceProvider:
            (voice?.provider as VoiceProvider | undefined) ?? null,
          defaultVoiceRef,
        });
        await refreshSettings();
        notifications.success('Organization default voice updated');
      } catch (error) {
        logger.error('Failed to save organization default voice', error);
        notifications.error('Failed to save organization default voice');
      } finally {
        setIsSavingOrgDefault(false);
      }
    },
    [getOrganizationsService, notifications, organizationId, refreshSettings],
  );

  const saveBrandDefault = useCallback(
    async (voice: Voice | null) => {
      if (!brandId) {
        notifications.error('Brand context is unavailable');
        return;
      }

      setIsSavingBrandDefault(true);

      try {
        const service = await getBrandsService();
        const defaultVoiceRef = buildDefaultVoiceRefFromVoice(voice);

        await service.updateAgentConfig(brandId, {
          defaultVoiceId: voice?.id ?? null,
          defaultVoiceRef,
        });
        await refreshBrands();
        notifications.success('Brand default voice updated');
      } catch (error) {
        logger.error('Failed to save brand default voice', error);
        notifications.error('Failed to save brand default voice');
      } finally {
        setIsSavingBrandDefault(false);
      }
    },
    [brandId, getBrandsService, notifications, refreshBrands],
  );

  const handleDeleteVoice = useCallback(
    async (voice: Voice) => {
      try {
        // An imported reference is unlinked locally; ElevenLabs keeps the
        // voice. A Genfeed clone is deleted from its owning account.
        if (voice.voiceSource === 'imported') {
          const service = await getVoicesService();
          await service.unlinkImportedVoice(voice.id);
        } else {
          const service = await getVoiceCloneService();
          await service.deleteClonedVoice(voice.id);
        }

        const needsOrgReset = matchesDefaultVoice(
          {
            defaultVoiceId: settings?.defaultVoiceId,
            defaultVoiceRef: orgDefaultVoiceRef,
          },
          voice,
        );
        const needsBrandReset = matchesDefaultVoice(
          {
            defaultVoiceId: selectedBrandState?.agentConfig?.defaultVoiceId,
            defaultVoiceRef: selectedBrandState?.agentConfig?.defaultVoiceRef,
          },
          voice,
        );

        if (needsOrgReset) {
          await saveOrganizationDefault(null);
        }

        if (needsBrandReset) {
          await saveBrandDefault(null);
        }

        notifications.success('Voice deleted');
        await refreshVoices();
      } catch (error) {
        logger.error('Failed to delete voice', error);
        notifications.error('Failed to delete voice');
      }
    },
    [
      getVoiceCloneService,
      getVoicesService,
      notifications,
      orgDefaultVoiceRef,
      refreshVoices,
      saveBrandDefault,
      saveOrganizationDefault,
      selectedBrandState?.agentConfig?.defaultVoiceId,
      selectedBrandState?.agentConfig?.defaultVoiceRef,
      settings?.defaultVoiceId,
    ],
  );

  const handleShareVoice = useCallback(
    async (voice: Voice) => {
      setSharingVoiceId(voice.id);

      try {
        const service = await getVoicesService();
        await service.shareImportedVoice(voice.id);
        notifications.success(
          translateShare('success', {
            name: getVoiceName(voice) || translateAsset('untitledVoice'),
          }),
        );
        await refreshVoices();
      } catch (error) {
        logger.error('Failed to share voice', error);
        notifications.error(translateShare('error'));
      } finally {
        setSharingVoiceId(null);
      }
    },
    [
      getVoicesService,
      notifications,
      refreshVoices,
      translateAsset,
      translateShare,
    ],
  );

  const orgDefaultContext = useMemo(
    () => ({
      defaultVoiceId: settings?.defaultVoiceId,
      defaultVoiceRef: orgDefaultVoiceRef,
    }),
    [settings?.defaultVoiceId, orgDefaultVoiceRef],
  );

  const brandDefaultContext = useMemo(
    () => ({
      defaultVoiceId: selectedBrandState?.agentConfig?.defaultVoiceId,
      defaultVoiceRef: selectedBrandState?.agentConfig?.defaultVoiceRef,
    }),
    [
      selectedBrandState?.agentConfig?.defaultVoiceId,
      selectedBrandState?.agentConfig?.defaultVoiceRef,
    ],
  );

  const handleAccountVoiceImported = useCallback(() => {
    refreshVoices().catch((error) => {
      logger.error('Failed to refresh voices after import', error);
    });
  }, [refreshVoices]);

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button
          label={translateAccountVoices('open')}
          onClick={() => setIsAccountImportOpen(true)}
          variant={ButtonVariant.SECONDARY}
        />
      </div>

      <VoiceCreateCallout
        connectHref={settingsModalHref('organization/integrations')}
        onUploadSample={handleOpenCloneModal}
        recordHref={href(APP_ROUTES.LIBRARY.VOICE_STUDIO)}
        twinHref={href(APP_ROUTES.LIBRARY.AVATAR_TWIN)}
      />

      {isAccountImportOpen ? (
        <ElevenLabsAccountVoicesDialog
          connectHref={settingsModalHref('organization/integrations')}
          onClose={() => setIsAccountImportOpen(false)}
          onImported={handleAccountVoiceImported}
        />
      ) : null}

      {voicesError && !isLoadingVoices ? (
        <Alert variant="destructive">
          <AlertDescription>{voicesError}</AlertDescription>
          <AlertActions>
            <Button
              label="Retry"
              variant={ButtonVariant.SECONDARY}
              onClick={() => {
                void refreshVoices();
              }}
            />
          </AlertActions>
        </Alert>
      ) : null}

      {isLoadingVoices ? (
        <VoiceLibrarySkeleton />
      ) : !voicesError ? (
        <VoiceCatalogList
          generateHref={
            isAgentAvailable ? href(APP_ROUTES.AGENT.NEW) : undefined
          }
          hasActiveFilters={hasActiveFilters}
          onClearFilters={handleClearFilters}
          onCloneVoice={handleOpenCloneModal}
          voices={voices}
        >
          {voices.map((voice) => (
            <VoiceLibraryRowItem
              key={voice.id}
              brandDefaultContext={brandDefaultContext}
              isSharing={sharingVoiceId === voice.id}
              isVoiceRemovable={(row) =>
                isVoiceRemovable(row) &&
                (canManageOrganization || !isSharedVoice(row))
              }
              onDeleteVoice={handleDeleteVoice}
              onSaveBrandDefault={selectedBrandState ? saveBrandDefault : null}
              onSaveOrganizationDefault={saveOrganizationDefault}
              onShareVoice={canManageOrganization ? handleShareVoice : null}
              orgDefaultContext={orgDefaultContext}
              savingDefault={
                isSavingBrandDefault
                  ? 'brand'
                  : isSavingOrgDefault
                    ? 'org'
                    : null
              }
              selectedBrandLabel={selectedBrandState?.label}
              voice={voice}
            />
          ))}
        </VoiceCatalogList>
      ) : null}

      {!voicesError ? (
        <div className="mt-4">
          <AutoPagination
            showTotal
            totalLabel={translateTotal('voices', {
              count: pageTotals.totalDocs,
            })}
            totals={pageTotals}
          />
        </div>
      ) : null}
    </div>
  );
}

function LibraryVoicesPageContent({
  scope,
}: {
  scope: PageScope.BRAND | PageScope.ORGANIZATION;
}) {
  return (
    <IngredientsLayout scope={scope} defaultType="voices">
      <LibraryVoicesContent scope={scope} />
    </IngredientsLayout>
  );
}

export default function LibraryVoicesPage({
  scope = PageScope.BRAND,
}: {
  scope?: PageScope.BRAND | PageScope.ORGANIZATION;
}) {
  return (
    <Suspense fallback={null}>
      <LibraryVoicesPageContent scope={scope} />
    </Suspense>
  );
}
