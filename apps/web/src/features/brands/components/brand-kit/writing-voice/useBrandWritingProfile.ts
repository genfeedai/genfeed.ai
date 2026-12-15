import { useBrand } from '@contexts/user/brand-context/brand-context';
import { LinkCategory } from '@genfeedai/contracts';
import type {
  IBrandAgentPlatformOverride,
  IBrandAgentStrategy,
  IBrandAgentVoice,
  IBrandVoiceCorpusSummary,
  IGeneratedBrandProfile,
} from '@genfeedai/contracts/interfaces';
import { parseCommaList } from '@helpers/utils/comma-list.util';
import { useAuthedService } from '@hooks/auth/use-authed-service/use-authed-service';
import type {
  AgentProfileFormState,
  AgentProfilePlatformOverrideFormState,
  AgentProfilePlatformOverrideSelectField,
  AgentProfilePlatformOverrideTextField,
  AgentProfilePromptingValue,
  AgentProfileTextField,
  BrandWritingVoiceEditorProps,
} from '@props/pages/brand-detail.props';
import { logger } from '@services/core/logger.service';
import { NotificationsService } from '@services/core/notifications.service';
import { BrandsService } from '@services/social/brands.service';
import { useTranslations } from 'next-intl';
import { useCallback, useRef, useState } from 'react';
import { useEnabledTextModelOptions } from '@/features/models/hooks/useEnabledTextModelOptions';
import { useOrganization } from '@/hooks/data/organization/use-organization/use-organization';
import {
  enqueueBrandAgentConfigSave,
  waitForBrandAgentConfigSaves,
} from './brand-agent-config-save-queue';
import { getBrandVoiceFailureView } from './brand-voice-failure.util';

const EXEMPLAR_SEPARATOR_PATTERN = /\n\s*---\s*\n/;

const AUTO_MODEL_SELECT_VALUE = '__auto__';
export const PLATFORM_OPTIONS = [
  { label: 'Twitter / X', value: 'twitter' },
  { label: 'Instagram', value: 'instagram' },
  { label: 'LinkedIn', value: 'linkedin' },
  { label: 'YouTube', value: 'youtube' },
  { label: 'TikTok', value: 'tiktok' },
];

function joinList(values?: string[] | string): string {
  if (Array.isArray(values)) {
    return values.join(', ');
  }

  return values ?? '';
}

/**
 * Writing rules and exemplars hold real sentences (commas included), so they
 * round-trip one rule per line and one exemplar per `---`-separated block.
 */
const EXEMPLAR_SEPARATOR = '\n---\n';

function joinLines(values?: string[]): string {
  return values?.join('\n') ?? '';
}

function parseLines(value: string): string[] {
  return value
    .split('\n')
    .map((item) => item.trim())
    .filter(Boolean);
}

function joinExemplars(values?: string[]): string {
  return values?.join(EXEMPLAR_SEPARATOR) ?? '';
}

function parseExemplars(value: string): string[] {
  return value
    .split(EXEMPLAR_SEPARATOR_PATTERN)
    .map((item) => item.trim())
    .filter(Boolean);
}

export const EMPTY_PLATFORM_OVERRIDE: AgentProfilePlatformOverrideFormState = {
  approvedHooks: '',
  audience: '',
  bannedPhrases: '',
  canonicalSource: '',
  contentTypes: '',
  defaultModel: '',
  doNotSoundLike: '',
  exemplarTexts: '',
  frequency: '',
  goals: '',
  messagingPillars: '',
  persona: '',
  sampleOutput: '',
  style: '',
  tone: '',
  values: '',
  writingRules: '',
};

function toPlatformOverrideFormState(
  override?: IBrandAgentPlatformOverride,
): AgentProfilePlatformOverrideFormState {
  const overrideVoice = override?.voice as
    | (IBrandAgentPlatformOverride['voice'] & {
        approvedHooks?: string[];
        bannedPhrases?: string[];
        canonicalSource?: 'brand' | 'founder' | 'hybrid';
        doNotSoundLike?: string[];
        exemplarTexts?: string[];
        messagingPillars?: string[];
        sampleOutput?: string;
        writingRules?: string[];
      })
    | undefined;

  return {
    approvedHooks: joinList(overrideVoice?.approvedHooks),
    audience: joinList(override?.voice?.audience),
    bannedPhrases: joinList(overrideVoice?.bannedPhrases),
    canonicalSource: overrideVoice?.canonicalSource ?? '',
    contentTypes: joinList(override?.strategy?.contentTypes),
    defaultModel: override?.defaultModel ?? '',
    doNotSoundLike: joinList(overrideVoice?.doNotSoundLike),
    exemplarTexts: joinList(overrideVoice?.exemplarTexts),
    frequency: override?.strategy?.frequency ?? '',
    goals: joinList(override?.strategy?.goals),
    messagingPillars: joinList(overrideVoice?.messagingPillars),
    persona: override?.persona ?? '',
    sampleOutput: overrideVoice?.sampleOutput ?? '',
    style: override?.voice?.style ?? '',
    tone: override?.voice?.tone ?? '',
    values: joinList(override?.voice?.values),
    writingRules: joinList(overrideVoice?.writingRules),
  };
}

function toFormState(brand: BrandWritingVoiceEditorProps['brand']) {
  const config = brand.agentConfig;

  return {
    defaultModel: config?.defaultModel ?? '',
    frequency: config?.strategy?.frequency ?? '',
    hasPrompting: Boolean(config?.prompting),
    persona: config?.persona ?? '',
    platformOverrides: Object.fromEntries(
      PLATFORM_OPTIONS.map((platform) => [
        platform.value,
        toPlatformOverrideFormState(
          config?.platformOverrides?.[platform.value],
        ),
      ]),
    ),
    promptingSeeds: config?.prompting?.seeds ?? [],
    promptingStarters: config?.prompting?.conversationStarters ?? [],
    strategyCompetitors: joinList(config?.strategy?.competitors),
    strategyContentTypes: joinList(config?.strategy?.contentTypes),
    strategyGoals: joinList(config?.strategy?.goals),
    strategyOffers: joinList(config?.strategy?.offers),
    strategyPlatforms: joinList(config?.strategy?.platforms),
    strategyTopics: joinList(config?.strategy?.topics),
    voiceApprovedHooks: joinList(config?.voice?.approvedHooks),
    voiceAudience: joinList(config?.voice?.audience),
    voiceBannedPhrases: joinList(config?.voice?.bannedPhrases),
    voiceCanonicalSource: config?.voice?.canonicalSource ?? 'brand',
    voiceDoNotSoundLike: joinList(
      (config?.voice as { doNotSoundLike?: string[] } | undefined)
        ?.doNotSoundLike,
    ),
    voiceExemplarTexts: joinExemplars(config?.voice?.exemplarTexts),
    voiceHashtags: joinList(config?.voice?.hashtags),
    voiceMessagingPillars: joinList(
      (config?.voice as { messagingPillars?: string[] } | undefined)
        ?.messagingPillars,
    ),
    voiceSampleOutput:
      (config?.voice as { sampleOutput?: string } | undefined)?.sampleOutput ??
      '',
    voiceStyle: config?.voice?.style ?? '',
    voiceTone: config?.voice?.tone ?? '',
    voiceValues: joinList(config?.voice?.values),
    voiceWritingRules: joinLines(config?.voice?.writingRules),
  };
}

function buildVoice(
  canonicalSource: 'brand' | 'founder' | 'hybrid',
  tone: string,
  style: string,
  audience: string,
  values: string,
  messagingPillars: string,
  doNotSoundLike: string,
  sampleOutput: string,
  approvedHooks: string,
  bannedPhrases: string,
  writingRules: string,
  exemplarTexts: string,
  hashtags: string,
): IBrandAgentVoice {
  return {
    approvedHooks: parseCommaList(approvedHooks),
    audience: parseCommaList(audience),
    bannedPhrases: parseCommaList(bannedPhrases),
    canonicalSource,
    doNotSoundLike: parseCommaList(doNotSoundLike),
    exemplarTexts: parseExemplars(exemplarTexts),
    hashtags: parseCommaList(hashtags),
    messagingPillars: parseCommaList(messagingPillars),
    sampleOutput: sampleOutput.trim(),
    style: style.trim(),
    tone: tone.trim(),
    values: parseCommaList(values),
    writingRules: parseLines(writingRules),
  } as IBrandAgentVoice;
}

function buildStrategy(
  contentTypes: string,
  platforms: string,
  frequency: string,
  goals: string,
  topics: string,
  offers: string,
  competitors: string,
): IBrandAgentStrategy {
  return {
    competitors: parseCommaList(competitors),
    contentTypes: parseCommaList(contentTypes),
    frequency: frequency.trim(),
    goals: parseCommaList(goals),
    offers: parseCommaList(offers),
    platforms: parseCommaList(platforms),
    topics: parseCommaList(topics),
  };
}

export function hasPlatformOverrideContent(
  override: AgentProfilePlatformOverrideFormState,
): boolean {
  return Boolean(
    override.persona ||
      override.defaultModel ||
      override.canonicalSource ||
      override.tone ||
      override.style ||
      override.audience ||
      override.approvedHooks ||
      override.bannedPhrases ||
      override.messagingPillars ||
      override.doNotSoundLike ||
      override.sampleOutput ||
      override.exemplarTexts ||
      override.values ||
      override.writingRules ||
      override.contentTypes ||
      override.goals ||
      override.frequency,
  );
}

function applyGeneratedProfileToForm(
  current: AgentProfileFormState,
  profile: IGeneratedBrandProfile,
  brandLabel?: string,
): AgentProfileFormState {
  const audience = joinList(profile.audience);
  const tone = profile.tone?.trim() ?? '';
  const style = profile.style?.trim() ?? '';
  const personaSeed = [
    brandLabel ? `Agents for ${brandLabel}` : 'Brand agents',
    tone && `sound ${tone}`,
    style && `write in a ${style} style`,
    audience && `for ${audience}`,
  ]
    .filter(Boolean)
    .join(' that ');

  return {
    ...current,
    persona: current.persona.trim() || personaSeed,
    strategyCompetitors:
      joinList(profile.strategy?.competitors) || current.strategyCompetitors,
    strategyContentTypes:
      joinList(profile.strategy?.topics) || current.strategyContentTypes,
    strategyGoals: joinList(profile.strategy?.goals) || current.strategyGoals,
    strategyOffers:
      joinList(profile.strategy?.offers) || current.strategyOffers,
    strategyTopics:
      joinList(profile.strategy?.topics) || current.strategyTopics,
    ...(profile.prompting &&
    (profile.prompting.seeds?.length ||
      profile.prompting.conversationStarters?.length)
      ? {
          hasPrompting: true,
          promptingSeeds: profile.prompting.seeds ?? [],
          promptingStarters: profile.prompting.conversationStarters ?? [],
        }
      : {}),
    voiceAudience: audience || current.voiceAudience,
    voiceDoNotSoundLike:
      joinList(profile.doNotSoundLike) || current.voiceDoNotSoundLike,
    voiceMessagingPillars:
      joinList(profile.messagingPillars) || current.voiceMessagingPillars,
    voiceSampleOutput:
      profile.sampleOutput?.trim() || current.voiceSampleOutput,
    voiceHashtags: joinList(profile.hashtags) || current.voiceHashtags,
    voiceStyle: style || current.voiceStyle,
    voiceTone: tone || current.voiceTone,
    voiceValues: joinList(profile.values) || current.voiceValues,
    // Prefer generated taglines as approved hooks when none are set yet.
    voiceApprovedHooks:
      current.voiceApprovedHooks.trim() || joinList(profile.taglines),
    // Exemplars are verbatim own posts and rules are measured from them, so a
    // fresh corpus read replaces them; an empty read keeps what is there.
    voiceExemplarTexts:
      joinExemplars(profile.exemplarTexts) || current.voiceExemplarTexts,
    voiceWritingRules:
      joinLines(profile.writingRules) || current.voiceWritingRules,
  };
}

function buildAgentConfigPayload(form: AgentProfileFormState) {
  return {
    defaultModel: form.defaultModel || undefined,
    persona: form.persona,
    platformOverrides: Object.fromEntries(
      Object.entries(form.platformOverrides)
        .filter(([, override]) => hasPlatformOverrideContent(override))
        .map(([platform, override]) => [
          platform,
          {
            defaultModel: override.defaultModel || undefined,
            persona: override.persona,
            strategy: {
              contentTypes: parseCommaList(override.contentTypes),
              frequency: override.frequency.trim(),
              goals: parseCommaList(override.goals),
              platforms: [platform],
            },
            voice: {
              approvedHooks: parseCommaList(override.approvedHooks),
              audience: parseCommaList(override.audience),
              bannedPhrases: parseCommaList(override.bannedPhrases),
              canonicalSource: override.canonicalSource || undefined,
              doNotSoundLike: parseCommaList(override.doNotSoundLike),
              exemplarTexts: parseCommaList(override.exemplarTexts),
              messagingPillars: parseCommaList(override.messagingPillars),
              sampleOutput: override.sampleOutput.trim(),
              style: override.style.trim(),
              tone: override.tone.trim(),
              values: parseCommaList(override.values),
              writingRules: parseCommaList(override.writingRules),
            },
          },
        ]),
    ),
    ...(form.hasPrompting
      ? {
          prompting: {
            conversationStarters: form.promptingStarters,
            seeds: form.promptingSeeds,
          },
        }
      : {}),
    strategy: buildStrategy(
      form.strategyContentTypes,
      form.strategyPlatforms,
      form.frequency,
      form.strategyGoals,
      form.strategyTopics,
      form.strategyOffers,
      form.strategyCompetitors,
    ),
    voice: buildVoice(
      form.voiceCanonicalSource,
      form.voiceTone,
      form.voiceStyle,
      form.voiceAudience,
      form.voiceValues,
      form.voiceMessagingPillars,
      form.voiceDoNotSoundLike,
      form.voiceSampleOutput,
      form.voiceApprovedHooks,
      form.voiceBannedPhrases,
      form.voiceWritingRules,
      form.voiceExemplarTexts,
      form.voiceHashtags,
    ),
  };
}

type AgentConfigPayload = ReturnType<typeof buildAgentConfigPayload>;

function isSameValue(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function changedKeys<T extends object>(before: T, after: T): Partial<T> {
  const changed: Partial<T> = {};

  for (const key of Object.keys(after) as Array<keyof T>) {
    if (!isSameValue(before[key], after[key])) {
      changed[key] = after[key];
    }
  }

  return changed;
}

/**
 * Only what an edit changed. The API merges `voice` and `strategy` key by key,
 * so a save that carries just its own keys cannot overwrite a field another
 * editor, tab or agent saved in the meantime. A full-form payload from a stale
 * snapshot did exactly that. `platformOverrides` is the exception: the API
 * replaces it wholesale, so a change to it carries the whole map.
 */
function buildAgentConfigPatch(
  previous: AgentProfileFormState,
  next: AgentProfileFormState,
): Partial<AgentConfigPayload> {
  const before = buildAgentConfigPayload(previous);
  const after = buildAgentConfigPayload(next);
  const patch: Partial<AgentConfigPayload> = {};

  if (!isSameValue(before.defaultModel, after.defaultModel)) {
    patch.defaultModel = after.defaultModel;
  }
  if (before.persona !== after.persona) {
    patch.persona = after.persona;
  }
  if (!isSameValue(before.prompting, after.prompting)) {
    patch.prompting = after.prompting;
  }
  if (!isSameValue(before.platformOverrides, after.platformOverrides)) {
    patch.platformOverrides = after.platformOverrides;
  }

  const voice = changedKeys(before.voice, after.voice);
  if (Object.keys(voice).length > 0) {
    patch.voice = voice;
  }

  const strategy = changedKeys(before.strategy, after.strategy);
  if (Object.keys(strategy).length > 0) {
    patch.strategy = strategy;
  }

  return patch;
}

export function useBrandWritingProfile({
  brand,
  brandId,
  onRefreshBrand,
}: BrandWritingVoiceEditorProps) {
  const notifications = NotificationsService.getInstance();
  const translate = useTranslations('pages.brandAgentProfile');
  const { refreshBrands } = useBrand();
  const { settings } = useOrganization();
  const [form, setForm] = useState<AgentProfileFormState>(() =>
    toFormState(brand),
  );
  const [isGenerating, setIsGenerating] = useState(false);
  const [voiceCorpus, setVoiceCorpus] =
    useState<IBrandVoiceCorpusSummary | null>(null);
  const formRef = useRef(form);

  const getBrandsService = useAuthedService((token: string) =>
    BrandsService.getInstance(token),
  );

  // A refreshed brand replaces local edits, during render so no frame shows the
  // stale form.
  const [seenBrand, setSeenBrand] = useState(brand);
  if (seenBrand !== brand) {
    const nextForm = toFormState(brand);
    formRef.current = nextForm;
    setSeenBrand(brand);
    setForm(nextForm);
  }

  const textModelOptions = useEnabledTextModelOptions(
    settings?.enabledModelIds,
  );

  const enqueueFormSave = useCallback(
    (
      updateForm: (current: AgentProfileFormState) => AgentProfileFormState,
    ): Promise<void> =>
      enqueueBrandAgentConfigSave(brandId, async () => {
        const previousForm = formRef.current;
        const nextForm = updateForm(previousForm);
        const patch = buildAgentConfigPatch(previousForm, nextForm);

        formRef.current = nextForm;
        setForm(nextForm);

        if (JSON.stringify(patch) === '{}') {
          return;
        }

        try {
          const service = await getBrandsService();
          try {
            await service.updateAgentConfig(brandId, patch);
          } catch (firstError) {
            // The patch only sets values, so sending it again is safe. One
            // retry absorbs a write the API lost to a concurrent update.
            logger.warn('Retrying brand agent profile save', {
              error: firstError,
            });
            await service.updateAgentConfig(brandId, patch);
          }
        } catch (error) {
          formRef.current = previousForm;
          setForm(previousForm);
          logger.error('Failed to save brand agent profile field', error);
          notifications.error(translate('saveErrorTitle'), {
            description: translate('failures.saveFailed'),
          });
          throw error;
        }

        // The save is stored by now. A failed refresh must not revert the field
        // or report the save as lost; the next refresh catches the page up.
        try {
          await refreshBrands();
          await onRefreshBrand();
        } catch (error) {
          logger.error(
            'Failed to refresh brand after agent profile save',
            error,
          );
        }
      }),
    [
      brandId,
      getBrandsService,
      notifications,
      onRefreshBrand,
      refreshBrands,
      translate,
    ],
  );

  const handleFieldSave = useCallback(
    (field: AgentProfileTextField, value: string) =>
      enqueueFormSave((current) => ({
        ...current,
        [field]: value,
      })),
    [enqueueFormSave],
  );

  const handleDefaultModelChange = useCallback(
    (value: string) => {
      void enqueueFormSave((current) => ({
        ...current,
        defaultModel: value,
      })).catch(() => undefined);
    },
    [enqueueFormSave],
  );

  const handleCanonicalSourceChange = useCallback(
    (value: AgentProfileFormState['voiceCanonicalSource']) => {
      void enqueueFormSave((current) => ({
        ...current,
        voiceCanonicalSource: value,
      })).catch(() => undefined);
    },
    [enqueueFormSave],
  );

  const handlePromptingSave = useCallback(
    (next: AgentProfilePromptingValue) =>
      enqueueFormSave((current) => ({
        ...current,
        hasPrompting: true,
        promptingSeeds: next.seeds,
        promptingStarters: next.conversationStarters,
      })),
    [enqueueFormSave],
  );

  const handlePlatformOverrideSave = useCallback(
    (
      platform: string,
      field: AgentProfilePlatformOverrideTextField,
      value: string,
    ) =>
      enqueueFormSave((current) => ({
        ...current,
        platformOverrides: {
          ...current.platformOverrides,
          [platform]: {
            ...current.platformOverrides[platform],
            [field]: value,
          },
        },
      })),
    [enqueueFormSave],
  );

  const handlePlatformOverrideSelectChange = useCallback(
    (
      platform: string,
      field: AgentProfilePlatformOverrideSelectField,
      value: string,
    ) => {
      void enqueueFormSave((current) => ({
        ...current,
        platformOverrides: {
          ...current.platformOverrides,
          [platform]: {
            ...current.platformOverrides[platform],
            [field]: value,
          },
        },
      })).catch(() => undefined);
    },
    [enqueueFormSave],
  );

  /**
   * One-click AI generation: the server learns the voice from this brand's own
   * posts (imported history + published posts) and uses the website or brand
   * details for positioning, then this fills the form and saves it.
   */
  const handleGenerate = useCallback(async () => {
    setIsGenerating(true);
    try {
      await waitForBrandAgentConfigSaves(brandId);
      const service = await getBrandsService();
      const websiteFromLinks = brand.links?.find(
        (link) =>
          link.category === LinkCategory.WEBSITE ||
          link.category === LinkCategory.OTHER,
      )?.url;
      const websiteCandidate =
        websiteFromLinks ||
        (typeof (brand as { website?: string }).website === 'string'
          ? (brand as { website?: string }).website
          : undefined);
      const website =
        typeof websiteCandidate === 'string' ? websiteCandidate.trim() : '';
      const profile = await service.generateBrandVoice(brandId, {
        brandId,
        ...(website ? { url: website } : {}),
      });
      setVoiceCorpus(profile.corpus);
      const nextForm = applyGeneratedProfileToForm(
        formRef.current,
        profile,
        brand.label,
      );
      formRef.current = nextForm;
      setForm(nextForm);
      await service.updateAgentConfig(
        brandId,
        buildAgentConfigPayload(nextForm),
      );
      await refreshBrands();
      await onRefreshBrand();
      if (profile.corpus.isSufficient) {
        notifications.success(translate('generateSuccess'), {
          description: translate('corpus.learnedFrom', {
            label: profile.corpus.label,
          }),
        });
      } else {
        notifications.warning(translate('corpus.thinTitle'), {
          description: profile.corpus.guidance,
        });
      }
    } catch (error) {
      logger.error('Failed to generate brand voice', error);
      // One notification naming the cause the API classified. The card's own
      // Generate button is the retry, so a retryable failure does not add a
      // toast action that would spend a second generation credit.
      notifications.error(translate('generateErrorTitle'), {
        description: translate(getBrandVoiceFailureView(error).messageKey),
      });
    } finally {
      setIsGenerating(false);
    }
  }, [
    brand,
    brandId,
    getBrandsService,
    notifications,
    onRefreshBrand,
    refreshBrands,
    translate,
  ]);

  return {
    AUTO_MODEL_SELECT_VALUE,
    form,
    handleCanonicalSourceChange,
    handleDefaultModelChange,
    handleFieldSave,
    handleGenerate,
    handlePlatformOverrideSave,
    handlePlatformOverrideSelectChange,
    handlePromptingSave,
    isGenerating,
    PLATFORM_OPTIONS,
    textModelOptions,
    voiceCorpus,
  };
}
