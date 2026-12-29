import { hasHiddenYoutubeHistory } from '@api/action-origin/youtube-app-only.records';
import type { EffectiveBrandAgentConfig } from '@api/collections/brands/utils/brand-agent-config-resolution.util';
import { withoutVoiceSamples } from '@api/helpers/interceptors/voice-samples/voice-samples.util';
import { readApprovedBrandOsVoice } from '@api/services/harness/brand-os-voice.util';
import type { IBrandOsRevision } from '@genfeedai/contracts/interfaces';
import { traced } from '@libs/tracing/traced';
import type { AssembledBrandContext } from './interfaces/context-assembly.interface';

/**
 * The voice fields an approved Brand OS revision owns. With an approved
 * revision they come from it alone: a field the revision leaves empty is empty,
 * never filled from the brand's own voice record, so the agent context layers
 * and the harness brief describe the same tone, style and banned phrases.
 * Fields the revision has no place for (hashtags, taglines, writing rules,
 * hooks, exemplars) stay as the record has them.
 */
export function withApprovedBrandVoice(
  config: EffectiveBrandAgentConfig,
  revision: IBrandOsRevision | null | undefined,
): EffectiveBrandAgentConfig {
  if (!revision) return config;
  const approved = readApprovedBrandOsVoice(revision);
  const hasApprovedVoice = Object.values(approved).some(
    (value) => value !== undefined,
  );
  if (!hasApprovedVoice && Object.keys(config.voice ?? {}).length === 0) {
    return config;
  }
  return { ...config, voice: { ...config.voice, ...approved } };
}

/** Layer 2: the brand's voice and strategy, as saved on its agent config. */
export function applyBrandGuidance(
  context: AssembledBrandContext,
  effectiveBrandAgentConfig: EffectiveBrandAgentConfig,
): void {
  const resolvedVoice = effectiveBrandAgentConfig.voice ?? {};
  const resolvedStrategy = effectiveBrandAgentConfig.strategy ?? {};

  if (Object.keys(resolvedVoice).length > 0) {
    context.voice = {
      approvedHooks: resolvedVoice.approvedHooks,
      audience: resolvedVoice.audience?.join(', '),
      bannedPhrases: resolvedVoice.bannedPhrases,
      canonicalSource: resolvedVoice.canonicalSource,
      doNotSoundLike: resolvedVoice.doNotSoundLike,
      exemplarTexts: resolvedVoice.exemplarTexts,
      hashtags: resolvedVoice.hashtags,
      messagingPillars: resolvedVoice.messagingPillars,
      sampleOutput: resolvedVoice.sampleOutput,
      style: resolvedVoice.style,
      taglines: resolvedVoice.taglines,
      tone: resolvedVoice.tone,
      values: resolvedVoice.values,
      writingRules: resolvedVoice.writingRules,
    };
  }

  if (Object.keys(resolvedStrategy).length > 0) {
    context.strategy = {
      competitors: resolvedStrategy.competitors,
      contentTypes: resolvedStrategy.contentTypes,
      frequency: resolvedStrategy.frequency,
      goals: resolvedStrategy.goals,
      offers: resolvedStrategy.offers,
      platforms: resolvedStrategy.platforms,
      topics: resolvedStrategy.topics,
    };
  }

  if (
    Object.keys(resolvedVoice).length > 0 ||
    Object.keys(resolvedStrategy).length > 0 ||
    effectiveBrandAgentConfig.persona ||
    effectiveBrandAgentConfig.defaultModel
  ) {
    context.layersUsed.push('brandGuidance');
  }
}

/**
 * A saved voice quotes past posts without saying where they were published, so
 * an outside caller reads the voice of a brand on YouTube without its samples.
 */
export const hideVoiceSamples = traced(
  'hideVoiceSamples',
  async (
    client: Parameters<typeof hasHiddenYoutubeHistory>[0],
    organizationId: string,
    brandId: string,
    context: AssembledBrandContext,
  ): Promise<void> => {
    if (
      context.voice &&
      (await hasHiddenYoutubeHistory(client, organizationId, brandId))
    ) {
      context.voice = withoutVoiceSamples(context.voice, () => true);
    }
  },
);
