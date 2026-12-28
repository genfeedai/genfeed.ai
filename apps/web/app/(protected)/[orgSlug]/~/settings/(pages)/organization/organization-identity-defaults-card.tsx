'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import {
  ButtonSize,
  ButtonVariant,
  CardEmptySize,
  VoiceProvider,
} from '@genfeedai/contracts';
import { APP_ROUTES } from '@genfeedai/contracts/constants';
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
import { useSettingsHref } from '@hooks/navigation/use-settings-href';
import { useResetOnChange } from '@hooks/utils/use-reset-on-change/use-reset-on-change';
import { useSyncedState } from '@hooks/utils/use-synced-state/use-synced-state';
import { EnvironmentService } from '@services/core/environment.service';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { OrganizationsService } from '@services/organization/organizations.service';
import SelectedAvatarPreview from '@ui/display/selected-avatar-preview/SelectedAvatarPreview';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@ui/primitives/select';
import SettingsRow from '@ui/settings/SettingsRow';
import SettingsSection from '@ui/settings/SettingsSection';
import { MetaLine } from '@ui/typography/meta-line';
import { getIngredientDisplayLabel } from '@utils/media/ingredient-type.util';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useCallback, useMemo, useState } from 'react';
import NoAssignedBrandState from '@/components/states/NoAssignedBrandState';
import { useVoiceCatalog } from '@/features/library/voices/hooks/use-voice-catalog';
import { useCanManageOrganization } from '@/features/settings/access/use-can-manage-organization';
import { UnsavedChanges } from '@/features/settings/components/UnsavedChanges';
import { useAvatarImages } from '@/hooks/data/ingredients/use-avatar-images/use-avatar-images';
import { useHeyGenCatalog } from '@/hooks/data/integrations/use-heygen-catalog';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';
import { useHasNoAssignedBrand } from '@/hooks/navigation/use-has-no-assigned-brand/use-has-no-assigned-brand';

/**
 * Avatars and voices belong to brands, so a member without one gets the notice
 * and no list is requested.
 */
export default function OrganizationIdentityDefaultsCard() {
  const translate = useTranslations('pages.identityDefaults');
  const translateSettings = useTranslations('common.settings');
  const hasNoAssignedBrand = useHasNoAssignedBrand();
  const canManage = useCanManageOrganization();

  return (
    <SettingsSection
      data-testid="org-identity-defaults-card"
      description={canManage ? undefined : translateSettings('adminOnly')}
      title={translate('organizationLabel')}
    >
      {hasNoAssignedBrand ? (
        <NoAssignedBrandState size={CardEmptySize.SM} />
      ) : (
        <OrganizationIdentityDefaultsForm canManage={canManage} />
      )}
    </SettingsSection>
  );
}

function OrganizationIdentityDefaultsForm({
  canManage,
}: {
  canManage: boolean;
}) {
  const translate = useTranslations('pages.identityDefaults');
  const translateAsset = useTranslations('ui.assetLabel');
  const { push } = useRouter();
  const { brandSlug, href } = useOrgUrl();
  const settingsHref = useSettingsHref();
  const settingsModalHref = useSettingsModalHref();
  const notifications = NotificationsService.getInstance();
  const { organizationId } = useBrand();
  const { refresh, settings } = useOrganization();
  const { avatars, isLoading: isLoadingAvatars } =
    useAvatarImages(organizationId);
  const heygen = useHeyGenCatalog();
  const orgDefaultVoiceRef = settings?.defaultVoiceRef as
    | DefaultVoiceRef
    | null
    | undefined;
  const { isLoading: isLoadingCatalog, voices: catalog } = useVoiceCatalog({
    isActive: true,
  });
  const getOrganizationsService = useAuthedService((token: string) =>
    OrganizationsService.getInstance(token),
  );

  const selectedDefaultVoice =
    catalog.find((voice) =>
      matchesDefaultVoice(
        {
          defaultVoiceId: settings?.defaultVoiceId,
          defaultVoiceRef: orgDefaultVoiceRef,
        },
        voice,
      ),
    ) ?? null;
  const defaultVoiceValue =
    orgDefaultVoiceRef?.provider === VoiceProvider.HEYGEN &&
    orgDefaultVoiceRef.externalVoiceId &&
    orgDefaultVoiceRef.ownership
      ? heyGenVoiceValue({
          ownership: orgDefaultVoiceRef.ownership,
          voiceId: orgDefaultVoiceRef.externalVoiceId,
        })
      : (selectedDefaultVoice?.id ?? settings?.defaultVoiceId ?? '');
  const [selectedVoiceId, setSelectedVoiceId] =
    useSyncedState(defaultVoiceValue);
  const defaultAvatarValue = settings?.defaultAvatarRef
    ? heyGenAvatarValue(settings.defaultAvatarRef)
    : (settings?.defaultAvatarIngredientId ?? '');
  const [selectedAvatarId, setSelectedAvatarId] = useState(defaultAvatarValue);
  const [isSaving, setIsSaving] = useState(false);
  const avatarLibraryHref = brandSlug
    ? href(APP_ROUTES.LIBRARY.AVATARS)
    : settingsHref(APP_ROUTES.SETTINGS.BRANDS);
  const voiceLibraryHref = brandSlug
    ? href(APP_ROUTES.LIBRARY.VOICES)
    : settingsHref(APP_ROUTES.SETTINGS.BRANDS);

  useResetOnChange(
    [settings?.defaultAvatarIngredientId, settings?.defaultAvatarRef],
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

  const currentVoiceSummary = useMemo(() => {
    if (settings?.defaultVoiceId || settings?.defaultVoiceRef) {
      const selectedVoice = catalog.find((voice) =>
        matchesDefaultVoice(
          {
            defaultVoiceId: settings?.defaultVoiceId,
            defaultVoiceRef: orgDefaultVoiceRef,
          },
          voice,
        ),
      );
      return selectedVoice
        ? `${getVoiceName(selectedVoice) || translateAsset('untitledVoice')} (${selectedVoice.provider})`
        : 'Saved voice default';
    }

    return 'No organization default voice';
  }, [
    catalog,
    settings?.defaultVoiceId,
    orgDefaultVoiceRef,
    settings?.defaultVoiceRef,
    translateAsset,
  ]);

  const selectedAvatar = useMemo(
    () => avatars.find((avatar) => avatar.id === selectedAvatarId) ?? null,
    [avatars, selectedAvatarId],
  );

  const currentAvatarSummary = useMemo(() => {
    if (settings?.defaultAvatarRef)
      return `${settings.defaultAvatarRef.label} (HeyGen · ${settings.defaultAvatarRef.ownership})`;
    const currentAvatar =
      avatars.find(
        (avatar) => avatar.id === settings?.defaultAvatarIngredientId,
      ) ?? null;

    if (!currentAvatar) return 'No default';

    return (
      getIngredientDisplayLabel(currentAvatar) || translateAsset('untitled')
    );
  }, [
    avatars,
    settings?.defaultAvatarIngredientId,
    settings?.defaultAvatarRef,
    translateAsset,
  ]);

  const handleSave = useCallback(async () => {
    if (!organizationId) {
      notifications.error('Organization context is unavailable');
      return;
    }

    setIsSaving(true);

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
      const service = await getOrganizationsService();
      await service.patchSettings(organizationId, {
        defaultAvatarRef: native ?? null,
        defaultAvatarIngredientId: native ? null : selectedAvatarId || null,
        defaultVoiceId: providerVoice ? null : (selectedVoice?.id ?? null),
        defaultVoiceProvider: providerVoice
          ? VoiceProvider.HEYGEN
          : ((selectedVoice?.provider as VoiceProvider | undefined) ?? null),
        defaultVoiceRef: providerVoice
          ? heyGenDefaultVoice(providerVoice)
          : buildDefaultVoiceRefFromVoice(selectedVoice),
      });
      await refresh();
      notifications.success('Organization identity defaults saved');
    } catch (error) {
      logger.error('Failed to save organization identity defaults', error);
      notifications.error('Failed to save organization identity defaults');
    } finally {
      setIsSaving(false);
    }
  }, [
    catalog,
    getOrganizationsService,
    heygen.avatars,
    heygen.voices,
    notifications,
    organizationId,
    refresh,
    selectedAvatarId,
    selectedVoiceId,
  ]);

  return (
    <div className="flex flex-col gap-3">
      <SettingsRow
        htmlFor="org-default-avatar"
        label={translate('avatarLabel')}
      >
        <Select
          disabled={!canManage || isLoadingAvatars}
          onValueChange={(value) =>
            setSelectedAvatarId(value === 'none' ? '' : value)
          }
          value={selectedAvatarId || 'none'}
        >
          <SelectTrigger
            id="org-default-avatar"
            className="w-full"
            data-testid="org-default-avatar-trigger"
          >
            <SelectValue
              placeholder={
                isLoadingAvatars
                  ? 'Loading avatars...'
                  : 'Select an avatar ingredient'
              }
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">{translate('none')}</SelectItem>
            {heygen.avatars.map((avatar) => (
              <SelectItem
                key={heyGenAvatarValue(avatar.avatarRef)}
                value={heyGenAvatarValue(avatar.avatarRef)}
                disabled={!avatar.avatarRef.readiness.usable}
              >
                <MetaLine
                  isInline
                  items={[
                    avatar.name,
                    avatar.avatarRef.ownership === 'public'
                      ? translate('publicPreset')
                      : translate('personalConnection'),
                    avatar.avatarRef.readiness.reason
                      ? avatar.avatarRef.readiness.reason
                      : null,
                  ]}
                />
              </SelectItem>
            ))}
            {avatars.map((avatar) => (
              <SelectItem key={avatar.id} value={avatar.id}>
                {getIngredientDisplayLabel(avatar) ||
                  translateAsset('untitled')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      <div className="flex flex-col gap-2">
        {selectedAvatar ? (
          <SelectedAvatarPreview
            description={translate('avatarDescription')}
            imageAlt={
              getIngredientDisplayLabel(selectedAvatar) || 'Selected avatar'
            }
            imageUrl={
              selectedAvatar.ingredientUrl ||
              `${EnvironmentService.assetsEndpoint}/placeholders/portrait.jpg`
            }
            title={
              getIngredientDisplayLabel(selectedAvatar) || 'Selected avatar'
            }
          />
        ) : null}
        {!isLoadingAvatars && avatars.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {translate('noAvatars')}
          </p>
        ) : null}
      </div>

      <SettingsRow
        htmlFor="org-default-voice-ref"
        label={translate('voiceLabel')}
      >
        <Select
          disabled={!canManage || isLoadingCatalog}
          onValueChange={(value) =>
            setSelectedVoiceId(value === 'none' ? '' : value)
          }
          value={selectedVoiceId || 'none'}
        >
          <SelectTrigger
            id="org-default-voice-ref"
            className="w-full"
            data-testid="org-default-voice-trigger"
          >
            <SelectValue
              placeholder={
                isLoadingCatalog
                  ? 'Loading voices...'
                  : 'Select a provider voice'
              }
            />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="none">{translate('none')}</SelectItem>
            {catalogOptions.map((voice) => (
              <SelectItem key={voice.value} value={voice.value}>
                {voice.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>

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
      {orgDefaultVoiceRef?.provider === VoiceProvider.HEYGEN &&
      !orgDefaultVoiceRef.connection ? (
        <InlineMessage size="xs" tone="muted">
          {translate('reselectVoice')}
        </InlineMessage>
      ) : null}
      <p className="text-xs text-muted-foreground">
        {translate('summary', {
          avatar: currentAvatarSummary,
          voice: currentVoiceSummary,
        })}
      </p>

      <div className="flex flex-wrap gap-2">
        <UnsavedChanges
          isDirty={
            selectedAvatarId !== defaultAvatarValue ||
            selectedVoiceId !== defaultVoiceValue
          }
        />
        {canManage ? (
          <Button
            type="button"
            data-testid="save-org-identity"
            onClick={() => {
              handleSave().catch((error) => {
                logger.error(
                  'Failed to save organization identity defaults',
                  error,
                );
              });
            }}
            isDisabled={isSaving}
            withWrapper={false}
          >
            {isSaving ? 'Saving...' : 'Save Organization Identity'}
          </Button>
        ) : null}
        <Button
          data-testid="browse-avatar-library"
          onClick={() => push(avatarLibraryHref)}
          type="button"
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        >
          {brandSlug
            ? 'Browse Avatar Library'
            : 'Select a Brand to Browse Avatars'}
        </Button>
        <Button
          onClick={() => push(voiceLibraryHref)}
          type="button"
          variant={ButtonVariant.SECONDARY}
          withWrapper={false}
        >
          {brandSlug
            ? 'Browse Voice Library'
            : 'Select a Brand to Browse Voices'}
        </Button>
      </div>
    </div>
  );
}
