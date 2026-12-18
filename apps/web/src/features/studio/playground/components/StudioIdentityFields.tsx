'use client';

import { useBrand } from '@contexts/user/brand-context/brand-context';
import { ButtonSize, ButtonVariant, VoiceProvider } from '@genfeedai/contracts';
import type { HeyGenGender } from '@genfeedai/contracts/interfaces';
import { cn } from '@genfeedai/helpers/formatting/cn/cn.util';
import { heyGenAvatarValue } from '@helpers/voice/heygen-identity.helper';
import { SHELL_CONTROL_HEIGHT_CLASS } from '@ui/constants/shell-chrome.constant';
import { Avatar } from '@ui/primitives/avatar';
import { Button } from '@ui/primitives/button';
import { InlineMessage } from '@ui/primitives/inline-message';
import { Input } from '@ui/primitives/input';
import { OptionTile, OptionTileGroup } from '@ui/primitives/option-tile';
import {
  Popover,
  PopoverPanelContent,
  PopoverTrigger,
} from '@ui/primitives/popover';
import { SegmentedControl } from '@ui/primitives/segmented-control';
import { Text } from '@ui/typography/text';
import { Check, Mic, UserRound } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactElement, useEffect, useRef, useState } from 'react';
import AvatarScenes from '@/features/avatar-scenes/AvatarScenes';
import StudioIdentityVoiceRow from '@/features/studio/playground/components/StudioIdentityVoiceRow';
import {
  type StudioIdentityOption,
  useStudioPlaygroundIdentities,
} from '@/features/studio/playground/hooks/useStudioPlaygroundIdentities';
import type { StudioPlaygroundSettings } from '@/features/studio/playground/types';
import {
  hasStudioAvatarSelection,
  hasStudioVoiceSelection,
  isVoiceGenderCompatible,
} from '@/features/studio/playground/utils/studio-identity-selection';
import {
  isStudioVoiceSelectionValid,
  resolveSpeakingVoiceProvider,
} from '@/features/studio/playground/utils/studio-voice-selection';
import type { StudioIdentityFieldsProps } from '@/features/studio/props/studio-playground.props';

const HEYGEN_VOICE_NOT_CONNECTED_MESSAGE =
  'No HeyGen Voice voices available. Connect your HeyGen account in Settings → Integrations to use your own voice clones.';
const HEYGEN_VOICE_NO_CLONES_MESSAGE =
  'No active HeyGen Voice clones yet. Create one in HeyGen, then reopen this picker.';
const PAGE_SIZE = 12;
const MAX_GENDER_FILTER_AUTO_PAGES = 5;

type IdentityTab = 'avatar' | 'voice';
type GenderFilter = 'all' | HeyGenGender;

const GENDER_FILTERS: readonly GenderFilter[] = ['all', 'female', 'male'];

function matchesGenderFilter(
  filter: GenderFilter,
  gender: HeyGenGender | null | undefined,
): boolean {
  return filter === 'all' || gender === filter;
}

function toVoicePatch(
  option: StudioIdentityOption,
): Partial<StudioPlaygroundSettings> {
  return {
    voiceRef: option.voiceRef,
    voiceId:
      option.voiceRef?.externalVoiceId ?? option.voiceRef?.internalVoiceId,
  };
}

/**
 * Identity picker for avatar/voice generation. Avatar videos need both an
 * avatar and a voice, chosen on separate tabs; a side rail shows the pair.
 * Voices whose stated gender differs from the avatar's are hidden.
 */
export default function StudioIdentityFields({
  isDisabled = false,
  onChange,
  settings,
  type,
}: StudioIdentityFieldsProps): ReactElement {
  const translate = useTranslations('agent.generationSetup');
  const translateAction = useTranslations('common.actions');
  const { selectedBrand } = useBrand();
  const isAvatarType = type === 'avatar';
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<IdentityTab>(
    isAvatarType ? 'avatar' : 'voice',
  );
  const [query, setQuery] = useState('');
  const [genderFilter, setGenderFilter] = useState<GenderFilter>('all');
  const [avatarLimit, setAvatarLimit] = useState(PAGE_SIZE);
  const [voiceLimit, setVoiceLimit] = useState(PAGE_SIZE);
  const prefilledBrandId = useRef<string | null>(null);
  const {
    avatarOptions,
    error,
    isLoadingIdentities,
    retry,
    voiceOptions,
    hasHeyGenPersonalConnection,
    hasHeyGenSpeechVoices,
    hasMoreAvatars,
    isHeyGenSpeechLoaded,
    loadMoreAvatars,
    isLoadingMoreAvatars,
  } = useStudioPlaygroundIdentities({ modelKey: settings.modelKey, type });

  const avatarValue = settings.avatarRef
    ? heyGenAvatarValue(settings.avatarRef)
    : settings.avatarPhotoUrl;
  const selectedAvatarOption = avatarOptions.find(
    (option) => option.value === avatarValue,
  );
  const selectedVoiceOption = voiceOptions.find(
    (option) =>
      (option.voiceRef?.externalVoiceId ?? option.voiceRef?.internalVoiceId) ===
        settings.voiceId &&
      option.voiceRef?.provider === settings.voiceRef?.provider &&
      (!settings.voiceRef?.ownership ||
        option.voiceRef?.ownership === settings.voiceRef.ownership),
  );
  const hasAvatar = hasStudioAvatarSelection(settings);
  const hasVoice = hasStudioVoiceSelection(settings);
  const avatarName =
    selectedAvatarOption?.name ?? settings.avatarRef?.label ?? undefined;
  const voiceName =
    selectedVoiceOption?.name ?? settings.voiceRef?.label ?? undefined;
  const avatarGender = isAvatarType ? selectedAvatarOption?.gender : null;

  const isHeyGenVoiceChosen =
    type === 'voice' &&
    resolveSpeakingVoiceProvider(settings.modelKey) === VoiceProvider.HEYGEN;
  const voiceUnavailableMessage =
    isHeyGenVoiceChosen && isHeyGenSpeechLoaded && !hasHeyGenSpeechVoices
      ? hasHeyGenPersonalConnection
        ? HEYGEN_VOICE_NO_CLONES_MESSAGE
        : HEYGEN_VOICE_NOT_CONNECTED_MESSAGE
      : null;
  // A saved Voice pick the chosen model (or HeyGen's current catalogue) can no
  // longer speak is cleared so the user re-picks instead of sending a mismatch.
  // An avatar voice id without its provider ref is cleared the same way.
  const isSavedVoiceStale =
    Boolean(settings.voiceId) &&
    (isAvatarType
      ? !settings.voiceRef
      : type === 'voice' &&
        (!isStudioVoiceSelectionValid(settings) ||
          (settings.voiceRef?.provider === VoiceProvider.HEYGEN &&
            isHeyGenSpeechLoaded &&
            !selectedVoiceOption)));
  // use-effect-audit: ignore clears a stale saved voice through the host settings callback
  useEffect(() => {
    if (isSavedVoiceStale) {
      onChange({ voiceRef: undefined, voiceId: undefined });
    }
  }, [isSavedVoiceStale, onChange]);

  // The brand's saved avatar and voice start as the visible pick, so there is
  // no hidden server-side fallback behind an empty selection.
  const brandDefaults = selectedBrand?.agentConfig;
  // use-effect-audit: ignore prefills the brand's saved avatar and voice through the host settings callback
  useEffect(() => {
    if (
      !isAvatarType ||
      !selectedBrand ||
      prefilledBrandId.current === selectedBrand.id
    ) {
      return;
    }
    prefilledBrandId.current = selectedBrand.id;
    const patch: Partial<StudioPlaygroundSettings> = {};
    if (!hasAvatar && brandDefaults?.defaultAvatarRef) {
      patch.avatarRef = brandDefaults.defaultAvatarRef;
    } else if (!hasAvatar && brandDefaults?.defaultAvatarPhotoUrl) {
      patch.avatarPhotoUrl = brandDefaults.defaultAvatarPhotoUrl;
    }
    const defaultVoiceRef = brandDefaults?.defaultVoiceRef;
    const defaultVoiceId =
      defaultVoiceRef?.externalVoiceId ?? defaultVoiceRef?.internalVoiceId;
    if (!hasVoice && defaultVoiceRef && defaultVoiceId) {
      patch.voiceRef = defaultVoiceRef;
      patch.voiceId = defaultVoiceId;
    }
    if (Object.keys(patch).length > 0) {
      onChange(patch);
    }
  }, [
    brandDefaults,
    hasAvatar,
    hasVoice,
    isAvatarType,
    onChange,
    selectedBrand,
  ]);

  const normalizedQuery = query.trim().toLowerCase();
  const matchingAvatars = avatarOptions.filter(
    (option) =>
      matchesGenderFilter(genderFilter, option.gender) &&
      option.label.toLowerCase().includes(normalizedQuery),
  );
  const compatibleVoices = voiceOptions.filter((option) =>
    isVoiceGenderCompatible(avatarGender, option.gender),
  );
  const matchingVoices = compatibleVoices.filter(
    (option) =>
      matchesGenderFilter(genderFilter, option.gender) &&
      option.label.toLowerCase().includes(normalizedQuery),
  );
  const isGenderFiltered =
    Boolean(avatarGender) && compatibleVoices.length < voiceOptions.length;

  // HeyGen cannot filter by gender, so a filtered view keeps paging until it
  // has a full page of matches, the catalogue is exhausted, or the page budget
  // for this filter is spent (a rare gender must not walk the whole catalogue).
  const autoPageCount = useRef(0);
  // use-effect-audit: ignore restarts the auto-paging budget when the gender filter changes
  useEffect(() => {
    void genderFilter;
    autoPageCount.current = 0;
  }, [genderFilter]);
  // use-effect-audit: ignore keeps paging the avatar catalogue until the gender filter has enough matches
  useEffect(() => {
    if (
      genderFilter === 'all' ||
      autoPageCount.current >= MAX_GENDER_FILTER_AUTO_PAGES ||
      activeTab !== 'avatar' ||
      !hasMoreAvatars ||
      isLoadingIdentities ||
      isLoadingMoreAvatars ||
      error ||
      matchingAvatars.length >= avatarLimit
    )
      return;
    autoPageCount.current += 1;
    void loadMoreAvatars();
  }, [
    activeTab,
    avatarLimit,
    error,
    genderFilter,
    hasMoreAvatars,
    isLoadingIdentities,
    isLoadingMoreAvatars,
    loadMoreAvatars,
    matchingAvatars.length,
  ]);

  const changeTab = (tab: IdentityTab) => {
    setActiveTab(tab);
    setQuery('');
    setAvatarLimit(PAGE_SIZE);
    setVoiceLimit(PAGE_SIZE);
  };

  const handleOpenChange = (isNextOpen: boolean) => {
    setIsOpen(isNextOpen);
    if (isNextOpen) {
      changeTab(isAvatarType && (!hasAvatar || hasVoice) ? 'avatar' : 'voice');
    }
  };

  const selectAvatar = (option: StudioIdentityOption) => {
    const isVoiceMismatched =
      Boolean(selectedVoiceOption) &&
      !isVoiceGenderCompatible(option.gender, selectedVoiceOption?.gender);
    onChange({
      avatarSceneUrl: undefined,
      avatarRef: option.avatarRef,
      avatarPhotoUrl: option.avatarRef ? undefined : option.value,
      ...(isVoiceMismatched ? { voiceRef: undefined, voiceId: undefined } : {}),
    });
    if (!hasVoice || isVoiceMismatched) {
      changeTab('voice');
    }
  };

  const missingMessage =
    isAvatarType && !hasAvatar && !hasVoice
      ? translate('identityPickBoth')
      : isAvatarType && !hasAvatar
        ? translate('identityPickAvatar')
        : !hasVoice
          ? translate('identityPickVoice')
          : null;
  const isComplete = missingMessage === null;

  const avatarThumbnail = (
    <Avatar
      fallback={<UserRound className="size-3.5" />}
      shape="square"
      size="xs"
      src={selectedAvatarOption?.preview}
    />
  );

  const voiceList = (
    <section aria-label={translate('identityVoiceGallery')}>
      {isGenderFiltered && avatarName ? (
        <p className="pb-2 text-xs text-muted-foreground">
          {translate('identityVoiceGenderFilter', { avatar: avatarName })}
        </p>
      ) : null}
      <div className="flex flex-col gap-1">
        {matchingVoices.slice(0, voiceLimit).map((option) => (
          <StudioIdentityVoiceRow
            key={option.value}
            gender={option.gender}
            isDisabled={isDisabled || option.disabled}
            isSelected={option.value === selectedVoiceOption?.value}
            name={option.name}
            onSelect={() => onChange(toVoicePatch(option))}
            previewUrl={option.preview}
            source={option.source}
          />
        ))}
      </div>
      {matchingVoices.length > voiceLimit ? (
        <Button
          label={translate('identityMoreVoices')}
          variant={ButtonVariant.GHOST}
          size={ButtonSize.SM}
          onClick={() => setVoiceLimit((limit) => limit + PAGE_SIZE)}
        />
      ) : null}
      {compatibleVoices.length > 0 && matchingVoices.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {translate('identityNoMatches')}
        </p>
      ) : null}
      {!compatibleVoices.length ? (
        <InlineMessage
          role={voiceUnavailableMessage ? 'status' : 'none'}
          size="xs"
          tone="muted"
        >
          {voiceUnavailableMessage ??
            translate(
              isLoadingIdentities ? 'identityLoading' : 'identityNoVoices',
            )}
        </InlineMessage>
      ) : null}
    </section>
  );

  const avatarGrid = (
    <section aria-label={translate('identityAvatarGallery')}>
      <OptionTileGroup
        ariaLabel={translate('identityAvatarGallery')}
        className="grid-cols-3 sm:grid-cols-4"
        columns={3}
        onValueChange={(value) => {
          const option = matchingAvatars.find((entry) => entry.value === value);
          if (option) {
            selectAvatar(option);
          }
        }}
        value={avatarValue}
      >
        {matchingAvatars.slice(0, avatarLimit).map((option) => (
          <OptionTile
            ariaLabel={option.label}
            isDisabled={isDisabled || option.disabled}
            key={option.value}
            layout="stack"
            size="sm"
            value={option.value}
          >
            <Avatar
              className="aspect-square"
              fallback={<UserRound className="size-8" />}
              shape="square"
              size="fill"
              src={option.preview}
            />
            <span className="w-full truncate text-xs font-medium">
              {option.name}
            </span>
            <span className="w-full truncate text-2xs text-muted-foreground">
              {option.source}
            </span>
          </OptionTile>
        ))}
      </OptionTileGroup>
      {matchingAvatars.length > avatarLimit || hasMoreAvatars ? (
        <Button
          label={translate('identityMoreAvatars')}
          variant={ButtonVariant.GHOST}
          size={ButtonSize.SM}
          isDisabled={isDisabled || isLoadingIdentities || isLoadingMoreAvatars}
          onClick={async () => {
            if (matchingAvatars.length <= avatarLimit && hasMoreAvatars)
              await loadMoreAvatars();
            setAvatarLimit((limit) => limit + PAGE_SIZE);
          }}
        />
      ) : null}
      {avatarOptions.length > 0 && matchingAvatars.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          {translate('identityNoMatches')}
        </p>
      ) : null}
      {!avatarOptions.length ? (
        <p className="text-xs text-muted-foreground">
          {translate(
            isLoadingIdentities ? 'identityLoading' : 'identityNoAvatars',
          )}
        </p>
      ) : null}
    </section>
  );

  const errorNotice = error ? (
    <div className="flex items-center gap-3 pb-3">
      <InlineMessage className="flex-1" role="alert" size="xs" tone="muted">
        {error}
      </InlineMessage>
      <Button
        ariaLabel={translate('identityRetryAria')}
        label={translateAction('retry')}
        isDisabled={isLoadingIdentities}
        onClick={retry}
        size={ButtonSize.SM}
        variant={ButtonVariant.SECONDARY}
      />
    </div>
  ) : null;

  const genderToggle = (
    <SegmentedControl
      ariaLabel={translate('identityGenderFilterAria')}
      onValueChange={(filter) => {
        setGenderFilter(filter);
        setAvatarLimit(PAGE_SIZE);
        setVoiceLimit(PAGE_SIZE);
      }}
      options={GENDER_FILTERS.map((filter) => ({
        label: translate(
          filter === 'all'
            ? 'identityGenderAll'
            : filter === 'female'
              ? 'identityGenderFemale'
              : 'identityGenderMale',
        ),
        value: filter,
      }))}
      size="sm"
      value={genderFilter}
    />
  );

  const searchInput = (
    <div className="flex flex-col gap-2">
      {genderToggle}
      <Input
        aria-label={translate(
          activeTab === 'avatar'
            ? 'identitySearchAvatars'
            : 'identitySearchVoices',
        )}
        placeholder={translate(
          activeTab === 'avatar'
            ? 'identitySearchAvatars'
            : 'identitySearchVoices',
        )}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setAvatarLimit(PAGE_SIZE);
          setVoiceLimit(PAGE_SIZE);
        }}
      />
    </div>
  );

  const tabBadge = (isDone: boolean) =>
    isDone ? (
      <Check aria-hidden className="size-3.5 text-success" />
    ) : (
      <span aria-hidden className="size-1.5 rounded-full bg-warning" />
    );

  const pairingSlot = (
    tab: IdentityTab,
    title: string,
    value: string | undefined,
    preview: ReactElement | null,
  ) => (
    <Button
      aria-current={activeTab === tab}
      ariaLabel={`${title}: ${value ?? translate('identityRequired')}`}
      className={cn(
        'flex h-auto w-full flex-col items-stretch gap-2 rounded-lg border bg-muted/20 p-2.5 text-left',
        activeTab === tab ? 'border-foreground/60' : 'border-border',
      )}
      onClick={() => changeTab(tab)}
      variant={ButtonVariant.UNSTYLED}
      withWrapper={false}
    >
      <span className="flex items-center justify-between text-2xs text-muted-foreground">
        {title}
        {value ? <Check className="size-3.5 text-success" /> : null}
      </span>
      {preview}
      {/* ui-guard-allow:inline-message-hand-built -- button label, tinted only while the identity value is missing */}
      <span
        className={cn(
          'truncate text-xs',
          value ? 'font-semibold' : 'text-warning',
        )}
      >
        {value ?? translate('identityRequired')}
      </span>
    </Button>
  );

  const presenter = settings.avatarRef
    ? heyGenAvatarValue(settings.avatarRef)
    : (selectedAvatarOption?.ingredientId ??
      (settings.avatarPhotoUrl &&
      settings.avatarPhotoUrl === brandDefaults?.defaultAvatarPhotoUrl
        ? brandDefaults.defaultAvatarIngredientId
        : undefined));
  return (
    <>
      <Popover open={isOpen} onOpenChange={handleOpenChange}>
        <PopoverTrigger asChild>
          <Button
            ariaLabel="Identity"
            className={cn(
              'min-w-0 max-w-full gap-1.5 px-2.5 text-xs font-medium',
              SHELL_CONTROL_HEIGHT_CLASS,
            )}
            isDisabled={isDisabled}
            size={ButtonSize.SM}
            textTransform="none"
            title={
              missingMessage ??
              [avatarName, voiceName].filter(Boolean).join(' · ')
            }
            variant={ButtonVariant.GHOST}
            withWrapper={false}
          >
            {isAvatarType ? (
              <span className="flex min-w-0 items-center gap-1.5">
                {hasAvatar ? (
                  avatarThumbnail
                ) : (
                  <UserRound className="size-3.5 shrink-0 text-warning" />
                )}
                {/* ui-guard-allow:inline-message-hand-built -- tab trigger label, tinted only while the avatar is missing */}
                <span
                  className={cn(
                    'max-w-32 truncate',
                    !hasAvatar && 'text-warning',
                  )}
                >
                  {avatarName ?? translate('identityTabAvatar')}
                </span>
                <span className="h-4 w-px shrink-0 bg-border" />
              </span>
            ) : null}
            <span className="flex min-w-0 items-center gap-1.5">
              <Mic
                className={cn('size-3.5 shrink-0', !hasVoice && 'text-warning')}
              />
              {/* ui-guard-allow:inline-message-hand-built -- tab trigger label, tinted only while the voice is missing */}
              <span
                className={cn('max-w-32 truncate', !hasVoice && 'text-warning')}
              >
                {voiceName ?? translate('identityTabVoice')}
              </span>
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverPanelContent
          align="start"
          className={cn(
            'flex max-h-[min(640px,var(--radix-popover-content-available-height,75vh))] flex-col overflow-hidden p-0',
            isAvatarType
              ? 'w-[min(760px,calc(100vw-2rem))]'
              : 'w-[min(560px,calc(100vw-2rem))]',
          )}
          side="top"
        >
          {isAvatarType ? (
            <div className="flex min-h-0 flex-1">
              <aside className="hidden w-48 shrink-0 flex-col gap-2.5 border-r border-border p-3 sm:flex">
                <Text as="p" variant="eyebrow">
                  {translate('identityPairing')}
                </Text>
                {pairingSlot(
                  'avatar',
                  translate('identityTabAvatar'),
                  avatarName,
                  <Avatar
                    className="aspect-[4/3]"
                    fallback={
                      <UserRound className="size-5 text-muted-foreground" />
                    }
                    shape="square"
                    size="fill"
                    src={selectedAvatarOption?.preview}
                  />,
                )}
                {pairingSlot(
                  'voice',
                  translate('identityTabVoice'),
                  voiceName,
                  null,
                )}
              </aside>
              <div className="flex min-w-0 flex-1 flex-col">
                <SegmentedControl
                  ariaLabel={translate('identityTabsAria')}
                  className="mx-3 mt-3"
                  onValueChange={changeTab}
                  options={[
                    {
                      badge: tabBadge(hasAvatar),
                      label: translate('identityTabAvatar'),
                      value: 'avatar',
                    },
                    {
                      badge: tabBadge(hasVoice),
                      label: translate('identityTabVoice'),
                      value: 'voice',
                    },
                  ]}
                  value={activeTab}
                />
                <div className="mt-2 min-h-0 flex-1 overflow-y-auto px-3 pb-3">
                  <div className="sticky top-0 z-10 bg-muted pb-3">
                    {searchInput}
                  </div>
                  {errorNotice}
                  {activeTab === 'avatar' ? avatarGrid : voiceList}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col">
              <div className="shrink-0 p-3 pb-2">{searchInput}</div>
              <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
                {errorNotice}
                {voiceList}
              </div>
            </div>
          )}
          <div className="flex shrink-0 items-center gap-3 border-t border-border px-3 py-2.5">
            <InlineMessage
              className="min-w-0 flex-1 truncate"
              role="none"
              size="xs"
              tone={isComplete ? 'muted' : 'warning'}
            >
              {missingMessage ??
                (isAvatarType
                  ? translate('identityPairSummary', {
                      avatar: avatarName ?? '',
                      voice: voiceName ?? '',
                    })
                  : voiceName)}
            </InlineMessage>
            <Button
              isDisabled={!isComplete}
              label={translate('identityDone')}
              onClick={() => setIsOpen(false)}
              size={ButtonSize.SM}
              variant={ButtonVariant.DEFAULT}
            />
          </div>
        </PopoverPanelContent>
      </Popover>
      {isAvatarType && presenter && selectedBrand?.id ? (
        <AvatarScenes
          key={presenter}
          brandId={selectedBrand.id}
          presenter={presenter}
          scenes={brandDefaults?.avatarScenes}
          isDisabled={isDisabled}
          selected={settings.avatarSceneUrl}
          onSelect={(avatarSceneUrl) => onChange({ avatarSceneUrl })}
        />
      ) : null}
    </>
  );
}
