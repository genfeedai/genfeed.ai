'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { getBrandOrganizationSlug } from '@contexts/user/brand-context/brand-context.helpers';
import { ButtonSize, ButtonVariant, VoiceProvider } from '@genfeedai/contracts';
import {
  APP_ROUTES,
  createBrandAppRoute,
} from '@genfeedai/contracts/constants';
import { useSettingsModalHref } from '@genfeedai/hooks/navigation/use-settings-href';
import {
  buildDefaultVoiceRefFromVoice,
  type DefaultVoiceRef,
  matchesDefaultVoice,
} from '@helpers/voice/default-voice-ref.helper';
import {
  heyGenAvatarValue,
  heyGenDefaultVoice,
  heyGenVoiceValue,
} from '@helpers/voice/heygen-identity.helper';
import { getVoiceName } from '@helpers/voice/voice-name.helper';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import { useOrgUrl } from '@hooks/navigation/use-org-url';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { useSyncedState } from '@hooks/utils/use-synced-state/use-synced-state';
import type { BrandDetailIdentityCardProps } from '@props/pages/brand-detail.props';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { BrandsService } from '@services/social/brands.service';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import SettingsSection from '@ui/settings/SettingsSection';
import { getIngredientDisplayLabel } from '@utils/media/ingredient-type.util';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import AvatarScenes from '@/features/avatar-scenes/AvatarScenes';
import { useVoiceCatalog } from '@/features/library/voices/hooks/use-voice-catalog';
import { UnsavedChanges } from '@/features/settings/components/UnsavedChanges';
import { useAvatarImages } from '@/hooks/data/ingredients/use-avatar-images/use-avatar-images';
import { useHeyGenCatalog } from '@/hooks/data/integrations/use-heygen-catalog';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';
import BrandIdentityActions from './BrandIdentityActions';
import BrandIdentityAvatarField from './BrandIdentityAvatarField';
import BrandIdentityVoiceField from './BrandIdentityVoiceField';

export default function BrandDetailIdentityCard({
  brand,
  brandId,
  onRefreshBrand,
}: BrandDetailIdentityCardProps) {
  const translate = useTranslations('pages.identityDefaults');
  const translateAsset = useTranslations('ui.assetLabel');
  const router = useRouter();
  const { orgSlug, orgHref } = useOrgUrl();
  const settingsModalHref = useSettingsModalHref();
  const ownerOrgSlug = getBrandOrganizationSlug(brand) || orgSlug;
  const libraryHref = (path: string) =>
    brand.slug
      ? createBrandAppRoute(ownerOrgSlug, brand.slug, path)
      : orgHref(path);
  const notifications = NotificationsService.getInstance();
  const { organizationId, refreshBrands } = useBrand();
  const { settings: orgSettings } = useOrganization();
  const { avatars, isLoading: isLoadingAvatars } =
    useAvatarImages(organizationId);
  const { isLoading: isLoadingCatalog, voices: catalog } = useVoiceCatalog({
    isActive: true,
  });

  const getBrandsService = useAuthedService((token: string) =>
    BrandsService.getInstance(token),
  );

  const heygen = useHeyGenCatalog();
  const brandDefaultVoiceRef = brand.agentConfig?.defaultVoiceRef as
    | DefaultVoiceRef
    | null
    | undefined;

  const orgDefaultVoiceRef = orgSettings?.defaultVoiceRef as
    | DefaultVoiceRef
    | null
    | undefined;

  const selectedDefaultVoice =
    catalog.find((voice) =>
      matchesDefaultVoice(
        {
          defaultVoiceId: brand.agentConfig?.defaultVoiceId,
          defaultVoiceRef: brandDefaultVoiceRef,
        },
        voice,
      ),
    ) ?? null;
  const defaultVoiceValue =
    brandDefaultVoiceRef?.provider === VoiceProvider.HEYGEN &&
    brandDefaultVoiceRef.externalVoiceId &&
    brandDefaultVoiceRef.ownership
      ? heyGenVoiceValue({
          ownership: brandDefaultVoiceRef.ownership,
          voiceId: brandDefaultVoiceRef.externalVoiceId,
        })
      : (selectedDefaultVoice?.id ?? brand.agentConfig?.defaultVoiceId ?? '');
  const [selectedVoiceId, setSelectedVoiceId] =
    useSyncedState(defaultVoiceValue);
  const defaultAvatarValue = brand.agentConfig?.defaultAvatarRef
    ? heyGenAvatarValue(brand.agentConfig.defaultAvatarRef)
    : (brand.agentConfig?.defaultAvatarIngredientId ?? '');
  const [selectedAvatarId, setSelectedAvatarId] = useState(defaultAvatarValue);
  const [isSavingIdentity, setIsSavingIdentity] = useState(false);

  useResetOnChange(
    [
      brand.agentConfig?.defaultAvatarIngredientId,
      brand.agentConfig?.defaultAvatarRef,
    ],
    () => setSelectedAvatarId(defaultAvatarValue),
  );

  const catalogOptions = useMemo(
    () => [
      ...catalog.map((voice) => ({
        label: `${getVoiceName(voice) || translateAsset('untitledVoice')} (${voice.provider})`,
        value: voice.id,
      })),
      ...heygen.voices.map((voice) => ({
        label: `${voice.name} (HeyGen · ${voice.ownership})`,
        value: heyGenVoiceValue(voice),
      })),
    ],
    [catalog, heygen.voices, translateAsset],
  );

  const selectedVoice = useMemo(
    () => catalog.find((voice) => voice.id === selectedVoiceId) ?? null,
    [catalog, selectedVoiceId],
  );

  const fallbackVoice = useMemo(() => {
    if (
      selectedVoiceId ||
      (!orgSettings?.defaultVoiceId && !orgSettings?.defaultVoiceRef)
    ) {
      return null;
    }

    return (
      catalog.find((voice) =>
        matchesDefaultVoice(
          {
            defaultVoiceId: orgSettings?.defaultVoiceId,
            defaultVoiceRef: orgDefaultVoiceRef,
          },
          voice,
        ),
      ) ?? null
    );
  }, [
    catalog,
    orgDefaultVoiceRef,
    orgSettings?.defaultVoiceId,
    orgSettings?.defaultVoiceRef,
    selectedVoiceId,
  ]);

  const previewVoice = selectedVoice ?? fallbackVoice;

  const currentVoiceSummary = useMemo(() => {
    if (brand.agentConfig?.defaultVoiceId || brandDefaultVoiceRef) {
      const selectedVoice = catalog.find((voice) =>
        matchesDefaultVoice(
          {
            defaultVoiceId: brand.agentConfig?.defaultVoiceId,
            defaultVoiceRef: brandDefaultVoiceRef,
          },
          voice,
        ),
      );
      return selectedVoice
        ? `${getVoiceName(selectedVoice) || translateAsset('untitledVoice')} (${selectedVoice.provider})`
        : 'Saved voice default';
    }

    if (orgSettings?.defaultVoiceId || orgSettings?.defaultVoiceRef) {
      const selectedVoice = catalog.find((voice) =>
        matchesDefaultVoice(
          {
            defaultVoiceId: orgSettings?.defaultVoiceId,
            defaultVoiceRef: orgDefaultVoiceRef,
          },
          voice,
        ),
      );
      return selectedVoice
        ? `${getVoiceName(selectedVoice) || translateAsset('untitledVoice')} (${selectedVoice.provider})`
        : 'Organization voice default';
    }

    return 'No brand-specific default voice';
  }, [
    brand.agentConfig?.defaultVoiceId,
    brandDefaultVoiceRef,
    catalog,
    translateAsset,
    orgSettings?.defaultVoiceId,
    orgDefaultVoiceRef,
    orgSettings?.defaultVoiceRef,
  ]);

  const selectedAvatar = useMemo(
    () => avatars.find((avatar) => avatar.id === selectedAvatarId) ?? null,
    [avatars, selectedAvatarId],
  );

  const currentAvatarSummary = useMemo(() => {
    const native =
      brand.agentConfig?.defaultAvatarRef ?? orgSettings?.defaultAvatarRef;
    if (native) return `${native.label} (HeyGen · ${native.ownership})`;
    const currentAvatar =
      avatars.find(
        (avatar) =>
          avatar.id ===
          (brand.agentConfig?.defaultAvatarIngredientId ??
            orgSettings?.defaultAvatarIngredientId),
      ) ?? null;

    if (!currentAvatar) {
      return brand.agentConfig?.defaultAvatarIngredientId ||
        orgSettings?.defaultAvatarIngredientId
        ? 'Saved avatar default'
        : 'No brand-specific default avatar';
    }

    return (
      getIngredientDisplayLabel(currentAvatar) || translateAsset('untitled')
    );
  }, [
    avatars,
    brand.agentConfig?.defaultAvatarIngredientId,
    orgSettings?.defaultAvatarIngredientId,
    brand.agentConfig?.defaultAvatarRef,
    orgSettings?.defaultAvatarRef,
    translateAsset,
  ]);

  const isUsingOrgFallback = useMemo(
    () =>
      !brand.agentConfig?.defaultVoiceId &&
      !brand.agentConfig?.defaultAvatarIngredientId &&
      Boolean(
        orgSettings?.defaultVoiceId || orgSettings?.defaultAvatarIngredientId,
      ),
    [
      brand.agentConfig?.defaultAvatarIngredientId,
      brand.agentConfig?.defaultVoiceId,
      orgSettings?.defaultAvatarIngredientId,
      orgSettings?.defaultVoiceId,
    ],
  );

  const handleSaveIdentity = useCallback(async () => {
    setIsSavingIdentity(true);

    try {
      const selectedVoice =
        selectedVoiceId.length > 0
          ? (catalog.find((voice) => voice.id === selectedVoiceId) ?? null)
          : null;

      const native = heygen.avatars.find(
        (avatar) => heyGenAvatarValue(avatar.avatarRef) === selectedAvatarId,
      )?.avatarRef;
      if (selectedAvatarId.startsWith('heygen:') && !native?.readiness.usable)
        throw new Error('Reselect an available HeyGen look.');
      const providerVoice = heygen.voices.find(
        (voice) => heyGenVoiceValue(voice) === selectedVoiceId,
      );
      if (selectedVoiceId.startsWith('heygen:') && !providerVoice)
        throw new Error('Reselect an available HeyGen voice.');
      const service = await getBrandsService();
      await service.updateAgentConfig(brandId, {
        defaultAvatarRef: native ?? null,
        defaultAvatarIngredientId: native ? null : selectedAvatarId || null,
        defaultVoiceId: providerVoice ? null : (selectedVoice?.id ?? null),
        defaultVoiceRef: providerVoice
          ? heyGenDefaultVoice(providerVoice)
          : buildDefaultVoiceRefFromVoice(selectedVoice),
      });
      await refreshBrands();
      await onRefreshBrand();
      notifications.success('Brand identity defaults saved');
    } catch (error) {
      logger.error('Failed to save brand identity defaults', error);
      notifications.error('Failed to save brand identity defaults');
    } finally {
      setIsSavingIdentity(false);
    }
  }, [
    brandId,
    catalog,
    getBrandsService,
    heygen.avatars,
    heygen.voices,
    notifications,
    onRefreshBrand,
    refreshBrands,
    selectedAvatarId,
    selectedVoiceId,
  ]);

  const handleSave = useCallback(() => {
    handleSaveIdentity().catch((error) => {
      logger.error('Failed to save brand identity defaults', error);
    });
  }, [handleSaveIdentity]);

  return (
    <SettingsSection
      data-testid="brand-identity-card"
      description={translate('brandDescription')}
      title={translate('brandLabel')}
    >
      <div className="flex flex-col gap-3">
        <UnsavedChanges
          isDirty={
            selectedAvatarId !== defaultAvatarValue ||
            selectedVoiceId !== defaultVoiceValue
          }
        />
        <BrandIdentityAvatarField
          avatars={avatars}
          providerAvatars={heygen.avatars}
          selectedAvatarId={selectedAvatarId}
          selectedAvatar={selectedAvatar}
          isLoadingAvatars={isLoadingAvatars}
          onAvatarChange={setSelectedAvatarId}
        />

        {selectedAvatarId ? (
          <AvatarScenes
            key={selectedAvatarId}
            brandId={brandId}
            presenter={selectedAvatarId}
            scenes={brand.agentConfig?.avatarScenes}
            onRefresh={onRefreshBrand}
            playgroundHref={libraryHref(APP_ROUTES.STUDIO.PLAYGROUND)}
          />
        ) : null}
        {heygen.error ? (
          <InlineMessage size="xs" tone="muted">
            {heygen.error}
          </InlineMessage>
        ) : null}
        {heygen.isReconnectRequired ? (
          <Button
            asChild
            size={ButtonSize.SM}
            variant={ButtonVariant.SECONDARY}
            className="w-fit"
          >
            <Link href={settingsModalHref('organization/integrations')}>
              {translate('reconnectHeygen')}
            </Link>
          </Button>
        ) : null}
        {brand.agentConfig?.heygenAvatarId &&
        !brand.agentConfig.defaultAvatarRef ? (
          <InlineMessage size="xs" tone="muted">
            {translate('reselectAvatar')}
          </InlineMessage>
        ) : null}
        {brandDefaultVoiceRef?.provider === VoiceProvider.HEYGEN &&
        !brandDefaultVoiceRef.connection ? (
          <InlineMessage size="xs" tone="muted">
            {translate('reselectVoice')}
          </InlineMessage>
        ) : null}
        <BrandIdentityVoiceField
          catalogOptions={catalogOptions}
          selectedVoiceId={selectedVoiceId}
          isLoadingCatalog={isLoadingCatalog}
          previewVoice={previewVoice}
          onVoiceChange={setSelectedVoiceId}
        />

        <BrandIdentityActions
          isSavingIdentity={isSavingIdentity}
          isUsingOrgFallback={isUsingOrgFallback}
          currentAvatarSummary={currentAvatarSummary}
          currentVoiceSummary={currentVoiceSummary}
          onSave={handleSave}
          onBrowseAvatars={() =>
            router.push(libraryHref(APP_ROUTES.LIBRARY.AVATARS))
          }
          onBrowseVoices={() =>
            router.push(libraryHref(APP_ROUTES.LIBRARY.VOICES))
          }
        />
      </div>
    </SettingsSection>
  );
}
