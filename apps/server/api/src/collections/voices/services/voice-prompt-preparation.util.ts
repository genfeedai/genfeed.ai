import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import { PromptEntity } from '@api/collections/prompts/entities/prompt.entity';
import type { PromptsService } from '@api/collections/prompts/services/prompts.service';
import {
  canonicalPromptSlotColumns,
  promptRenderRecord,
} from '@api/collections/prompts/utils/prompt-slots.util';
import { unavailableRequestedSkill } from '@api/collections/skills/utils/requested-skill-slugs.util';
import type { GenerateVoiceDto } from '@api/collections/voices/dto/generate-voice.dto';
import type { MediaPromptEnhancementService } from '@api/services/harness/media-prompt-enhancement.service';
import type { MediaCreativeDirection } from '@api/services/prompt-enhancement/media-prompt-output.util';
import type {
  CanonicalStructuredPrompt,
  StructuredPromptSlotProvenance,
  VoiceStructuredPrompt,
} from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import type { GenerationHarnessReceipt } from '@genfeedai/contracts/interfaces';
import {
  humanizePromptToken,
  normalizeCanonicalStructuredPrompt,
  renderModelWirePrompt,
} from '@genfeedai/harness';
import { traced } from '@libs/tracing/traced';

export type VoiceLockedSlots = Partial<
  Omit<VoiceStructuredPrompt, 'assetType'>
>;

function clean(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? humanizePromptToken(trimmed) : undefined;
}

function labeled(label: string, value: string | undefined): string | undefined {
  const cleaned = clean(value);
  return cleaned ? `${label}: ${cleaned}` : undefined;
}

/**
 * Extract explicit user-provided voice slots (always defaulting `isVerbatim`
 * to `true` so spoken copy stays byte-for-byte untouched unless opted out)
 * plus binding enhancer direction lines.
 */
export function buildVoiceDirection(dto: GenerateVoiceDto): {
  enhancer: MediaCreativeDirection;
  isVerbatim: boolean;
  lockedSlots: VoiceLockedSlots;
} {
  const isVerbatim = dto.isVerbatim !== false;
  const normalized = normalizeCanonicalStructuredPrompt({
    assetType: 'voice',
    delivery: dto.delivery,
    emphasis: dto.emphasis,
    intent: dto.intent,
    isVerbatim,
    pacing: dto.pacing,
    script: dto.text,
  }) as VoiceStructuredPrompt;

  const { assetType: _assetType, ...lockedSlots } = normalized;
  const lines = [
    isVerbatim
      ? 'Script mode: Verbatim (do not alter a single character of script)'
      : 'Script mode: Enhanced (polish phrasing for natural spoken delivery)',
    labeled('Delivery', dto.delivery),
    labeled('Pacing', dto.pacing),
    normalized.emphasis?.length
      ? `Emphasis: ${normalized.emphasis.join(', ')}`
      : undefined,
  ].filter((line): line is string => !!line);

  return {
    enhancer: { lines },
    isVerbatim,
    lockedSlots,
  };
}

/**
 * The speed of a voice, from a number or from a pace in words. The enhancer's
 * pace counts only when the person let it polish the script.
 */
export function chosenVoiceSpeed(
  dto: Pick<GenerateVoiceDto, 'isVerbatim' | 'pacing' | 'speed' | 'text'>,
  enhanced?: CanonicalStructuredPrompt,
): number | undefined {
  const pacing =
    (dto.isVerbatim === false && enhanced?.assetType === 'voice'
      ? enhanced.pacing
      : undefined) ?? dto.pacing;
  if (dto.speed !== undefined || !pacing) return dto.speed;
  return renderModelWirePrompt({
    assetType: 'voice',
    isVerbatim: true,
    pacing,
    script: dto.text,
  }).voiceSettings?.speed;
}

export interface PreparedVoicePrompt {
  generationHarness?: GenerationHarnessReceipt;
  promptId?: string;
  speed?: number;
  spokenText: string;
}

/**
 * Run the unified structured prompt pipeline for Voice (TTS):
 * - A selected skill only steers enhancement; its text is never spoken.
 * - Preserves `dto.text` byte-for-byte whenever `isVerbatim !== false`.
 * - Resolves provider speed from explicit `dto.speed` or structured `pacing`.
 * - Persists a canonical `Prompt` row (`assetType: 'voice'`) when
 *   `promptsService` is wired.
 */
export const prepareVoiceStructuredPrompt = traced(
  'prepareVoiceStructuredPrompt',
  async (params: {
    dto: GenerateVoiceDto;
    enhancementService?: MediaPromptEnhancementService;
    model: string;
    promptsService?: PromptsService;
    user: User;
  }): Promise<PreparedVoicePrompt> => {
    const { dto, enhancementService, model, promptsService, user } = params;
    const { enhancer, isVerbatim, lockedSlots } = buildVoiceDirection(dto);
    const brandId = user.brandId;

    if (dto.requestedSkillSlugs?.length && !(enhancementService && brandId))
      throw unavailableRequestedSkill();
    let generationHarness: GenerationHarnessReceipt | undefined;
    if (enhancementService && brandId) {
      generationHarness = await enhancementService.enhance({
        actorUserId: user.userId ?? user.id,
        apiKeyId: user.apiKeyId,
        brandId,
        ...(dto.brandMode ? { brandMode: dto.brandMode } : {}),
        contentType: 'voice',
        creativeDirection: enhancer,
        harness: dto.harness,
        isApiKey: user.isApiKey,
        lockedSlots,
        model,
        organizationId: user.organizationId,
        prompt: dto.text,
        ...(dto.requestedSkillSlugs?.length
          ? { requestedSkillSlugs: dto.requestedSkillSlugs }
          : {}),
        scopes: user.scopes,
      });
    }

    const canonical: VoiceStructuredPrompt =
      generationHarness?.structuredPrompt?.assetType === 'voice'
        ? {
            ...generationHarness.structuredPrompt,
            isVerbatim,
            ...(isVerbatim ? { script: dto.text } : {}),
          }
        : ({
            assetType: 'voice',
            ...lockedSlots,
            isVerbatim,
            script: dto.text,
          } as VoiceStructuredPrompt);

    const compiled = renderModelWirePrompt(canonical);
    // Belt-and-suspenders: verbatim speech is NEVER altered by any downstream step.
    const spokenText = isVerbatim ? dto.text : compiled.prompt || dto.text;
    const speed = chosenVoiceSpeed(dto, canonical);

    if (generationHarness) {
      generationHarness.enhancedPrompt = spokenText;
      generationHarness.structuredPrompt = canonical;
    }

    const provenance: StructuredPromptSlotProvenance | undefined =
      generationHarness?.slotProvenance ??
      (Object.keys(lockedSlots).length > 0
        ? Object.fromEntries(
            Object.keys(lockedSlots)
              .filter((key) => key !== 'isVerbatim')
              .map((key) => [key, 'user' as const]),
          )
        : undefined);

    let promptId: string | undefined;
    if (promptsService) {
      const createdPrompt = await promptsService.create(
        new PromptEntity({
          brandId: brandId ?? null,
          model,
          organizationId: user.organizationId,
          original: dto.text,
          speech: spokenText,
          userId: user.userId ?? user.id,
          ...canonicalPromptSlotColumns(canonical, provenance),
          ...promptRenderRecord(spokenText),
        }),
      );
      promptId = String(createdPrompt.id);
    }

    return {
      ...(generationHarness ? { generationHarness } : {}),
      ...(promptId ? { promptId } : {}),
      ...(speed !== undefined ? { speed } : {}),
      spokenText,
    };
  },
);
