import { normalizeRequestedSkillSlugs } from '@api/collections/skills/utils/requested-skill-slugs.util';
import { BrandIdentitySnapshotService } from '@api/services/branded-generation-receipts/brand-identity-snapshot.service';
import { BrandIdentityIntegrityError } from '@api/services/branded-generation-receipts/brand-identity-snapshot-projection.util';
import type { BrandedGenerationActorV1 } from '@api/services/branded-generation-receipts/branded-generation-receipts.types';
import { BrandedModeResolverService } from '@api/services/branded-text-generation/branded-mode-resolver.service';
import { GenerationHarnessSettingsService } from '@api/services/harness/generation-harness-settings.service';
import { ContentHarnessService } from '@api/services/harness/harness.service';
import { collectKnowledgeReceipts } from '@api/services/harness/harness-context-sources.util';
import { HarnessGenerationService } from '@api/services/harness/harness-generation.service';
import {
  formatKeptWordingLines,
  generationContextFields,
  type MediaCreativeDirection,
  type MediaGenerationContext,
} from '@api/services/prompt-enhancement/media-prompt-output.util';
import {
  type ResolveProductionVocabularyInput,
  resolveProductionVocabulary,
} from '@api/services/prompt-enhancement/production-vocabulary.util';
import {
  PromptEnhancementResponseError,
  type PromptEnhancementResult,
  PromptEnhancementService,
} from '@api/services/prompt-enhancement/prompt-enhancement.service';
import type { StructuredMediaLockedSlots } from '@api/services/prompt-enhancement/structured-media-prompt-output.util';
import type {
  StructuredPromptAssetType,
  StructuredPromptSlotProvenance,
} from '@genfeedai/contracts/api-types/contracts/structured-asset-prompt.contract';
import type {
  BrandIdentitySnapshotV1,
  GenerationBrandMode,
  GenerationHarnessReceipt,
  GenerationHarnessSettings,
  GenerationPromptAuthor,
  KnowledgeSelection,
} from '@genfeedai/contracts/interfaces';
import {
  buildMediaEnhancerBrief,
  buildMediaPromptFromHarness,
  buildMusicBrandSound,
  type ContentHarnessBrief,
  normalizeCanonicalStructuredPrompt,
  selectMediaKnowledgeSources,
} from '@genfeedai/harness';
import { resolveMediaSubjectLock } from '@genfeedai/helpers/brand/brand-offering.helper';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';

const ERROR_CODE_PATTERN = /^[A-Z0-9_]{1,40}$/;
const ERROR_NAME_PATTERN = /^\w{1,64}$/;

export interface MediaPromptEnhancementInput {
  actorUserId: string;
  isApiKey?: boolean;
  apiKeyId?: string;
  scopes?: string[];
  organizationId: string;
  brandId: string;
  prompt: string;
  promptId?: string;
  requestedSkillSlugs?: string[];
  contentType: StructuredPromptAssetType;
  /** The user's explicit Studio picks, bound into the enhanced prompt. */
  creativeDirection?: MediaCreativeDirection;
  /** What is attached to the generation; given to the enhancer and listed on the receipt. */
  generationContext?: MediaGenerationContext;
  /**
   * Keep the caller's wording: no model rewrites the prompt. Reference-role
   * lines and the brand's constraints are appended; the receipt says so.
   */
  keepWording?: boolean;
  /** Explicit user structured slots locked server-side during enhancement and preserved in raw mode. */
  lockedSlots?: StructuredMediaLockedSlots;
  /** Video only: whether the target model generates audio. */
  hasAudio?: boolean;
  /** Voice only: whether the target TTS model supports expression tags/emphasis cues. */
  supportsExpressionTags?: boolean;
  model?: string;
  harness?: boolean;
  /**
   * `raw` is the user's explicit opt-out: the prompt goes to the provider as
   * typed and no brand identity is resolved. Approved and provisional modes
   * are always resolved here, never supplied by a caller.
   */
  brandMode?: 'raw';
  /** Recorded on the receipt when the prompt came from an agent proposal. */
  promptAuthor?: GenerationPromptAuthor;
  /** An explicit Knowledge pick; absent means automatic brand retrieval. */
  knowledgeSelection?: KnowledgeSelection;
}

type MediaPromptEnhancementStage =
  | 'brand_identity'
  | 'brief'
  | 'provider'
  | 'response'
  | 'receipt';

function brandOfferingCorpus(
  snapshot: BrandIdentitySnapshotV1,
  brief: ContentHarnessBrief,
  prompt: string,
): string {
  const identity = snapshot.identity;
  const voice = snapshot.voice;
  return [
    prompt,
    identity?.description,
    identity?.positioning,
    identity?.name,
    voice?.tone,
    voice?.style,
    ...(voice?.audience ?? []),
    ...(voice?.messagingPillars ?? []),
    ...brief.systemDirectives,
    ...brief.styleDirectives,
    ...brief.guardrails,
    ...brief.sources.map((source) => source.content),
  ]
    .filter((value): value is string => typeof value === 'string')
    .join('\n');
}

/**
 * Provider and database errors can echo the prompt or brand guidance in their
 * message, so only the error class, a numeric HTTP status and a shouty error
 * code (`ECONNRESET`, `P2028`) are logged, never the message text.
 */
function describeEnhancementError(error: unknown): {
  errorCode?: string;
  errorName: string;
  errorStatus?: number;
} {
  if (!(error instanceof Error)) return { errorName: 'NonError' };
  const { code, status, statusCode } = error as unknown as Record<
    string,
    unknown
  >;
  const httpStatus = [status, statusCode].find(
    (value): value is number =>
      typeof value === 'number' &&
      Number.isInteger(value) &&
      value >= 100 &&
      value <= 599,
  );
  return {
    ...(typeof code === 'string' && ERROR_CODE_PATTERN.test(code)
      ? { errorCode: code }
      : {}),
    errorName: ERROR_NAME_PATTERN.test(error.constructor.name)
      ? error.constructor.name
      : 'Error',
    ...(httpStatus === undefined ? {} : { errorStatus: httpStatus }),
  };
}

function hasKnowledgeSelection(
  selection: KnowledgeSelection | undefined,
): selection is KnowledgeSelection {
  return Boolean(
    selection?.sourceIds?.length ||
      selection?.spaceIds?.length ||
      selection?.purposes?.length,
  );
}

function buildLockedUserReceiptFields(
  contentType: StructuredPromptAssetType,
  lockedSlots: StructuredMediaLockedSlots | undefined,
): Pick<GenerationHarnessReceipt, 'slotProvenance' | 'structuredPrompt'> {
  if (!lockedSlots) return {};
  const normalized = normalizeCanonicalStructuredPrompt({
    ...lockedSlots,
    assetType: contentType,
  });
  const slotKeys = Object.keys(normalized).filter(
    (key) => key !== 'assetType' && key !== 'isVerbatim',
  );
  if (slotKeys.length === 0) return {};
  const slotProvenance: StructuredPromptSlotProvenance = {};
  for (const key of slotKeys) {
    slotProvenance[key] = 'user';
  }
  return { slotProvenance, structuredPrompt: normalized };
}

/** Whether this request enhances, and which setting decided it. */
function resolveEnhancementSwitch(
  input: MediaPromptEnhancementInput,
  preferences: GenerationHarnessSettings,
  hasKnowledge: boolean,
): Pick<GenerationHarnessReceipt, 'source'> & {
  isEnabled: boolean;
  isRaw: boolean;
} {
  const isRaw = input.brandMode === 'raw';
  // An explicit Knowledge pick only reaches the prompt through enhancement,
  // so it turns enhancement on for this request unless the request itself
  // turned it off. A raw request never enhances.
  const isEnabled =
    !isRaw &&
    (input.harness ??
      (preferences.isEnabled || hasKnowledge || Boolean(input.keepWording)));
  const isRequestChoice =
    isRaw ||
    input.harness !== undefined ||
    (hasKnowledge && !preferences.isEnabled);
  return {
    isEnabled,
    isRaw,
    source: isRequestChoice ? 'request' : preferences.source,
  };
}

/** Receipt terms for an image or video prompt; the caller's text by default. */
function visualVocabulary(
  input: MediaPromptEnhancementInput,
  enhanced?: Omit<ResolveProductionVocabularyInput, 'originalPrompt'>,
): Pick<GenerationHarnessReceipt, 'vocabulary'> {
  if (input.contentType !== 'image' && input.contentType !== 'video') return {};
  const vocabulary = resolveProductionVocabulary({
    finalPrompt: input.prompt,
    ...enhanced,
    originalPrompt: input.prompt,
  });
  return vocabulary.length > 0 ? { vocabulary } : {};
}

@Traced()
@Injectable()
export class MediaPromptEnhancementService {
  constructor(
    private readonly settings: GenerationHarnessSettingsService,
    private readonly harness: HarnessGenerationService,
    private readonly contentHarness: ContentHarnessService,
    private readonly promptEnhancement: PromptEnhancementService,
    private readonly modes: BrandedModeResolverService,
    private readonly snapshots: BrandIdentitySnapshotService,
    private readonly logger: LoggerService,
  ) {}

  async enhance(
    input: MediaPromptEnhancementInput,
  ): Promise<GenerationHarnessReceipt> {
    const requestedSkillSlugs = normalizeRequestedSkillSlugs(
      input.requestedSkillSlugs,
    );
    const preferences = await this.settings.get(
      input.organizationId,
      input.brandId,
    );
    const knowledgeSelection = hasKnowledgeSelection(input.knowledgeSelection)
      ? input.knowledgeSelection
      : undefined;
    const { isEnabled, isRaw, source } = resolveEnhancementSwitch(
      input,
      preferences,
      Boolean(knowledgeSelection),
    );
    const lockedReceiptFields = buildLockedUserReceiptFields(
      input.contentType,
      input.lockedSlots,
    );
    const receipt: GenerationHarnessReceipt = {
      originalPrompt: input.prompt,
      enhancedPrompt: input.prompt,
      ...lockedReceiptFields,
      brandId: input.brandId,
      brandMode: 'raw',
      ...(input.promptAuthor ? { promptAuthor: input.promptAuthor } : {}),
      status: 'skipped',
      source,
      appliedPacks: [],
    };
    if (!isEnabled) {
      if (requestedSkillSlugs?.length || knowledgeSelection)
        throw new BadRequestException(
          isRaw
            ? 'Remove selected skills and Knowledge to generate without brand.'
            : 'Enable enhancement or remove selected skills and Knowledge before generating.',
        );
      return { ...receipt, ...visualVocabulary(input) };
    }
    let stage: MediaPromptEnhancementStage = 'brand_identity';
    try {
      const { mode, snapshot } = await this.resolveBrandIdentity(input);
      stage = 'brief';
      const briefContentType =
        input.contentType === 'voice' ? 'script' : input.contentType;
      const brief = await this.harness.resolveBrief({
        userId: input.actorUserId,
        isApiKey: input.isApiKey,
        apiKeyId: input.apiKeyId,
        scopes: input.scopes,
        organizationId: input.organizationId,
        brandId: input.brandId,
        brandRevisionId: snapshot.revisionId,
        contentType: briefContentType,
        topic: input.prompt,
        includeContentMemory: true,
        surface: 'media',
        ...(knowledgeSelection ? { knowledgeSelection } : {}),
      });
      if (!brief) throw new Error('Harness brief is unavailable');
      stage = 'provider';
      const contextFields = generationContextFields(input.generationContext);
      const isVisual =
        input.contentType === 'image' || input.contentType === 'video';
      const subjectLock = isVisual
        ? resolveMediaSubjectLock(
            input.prompt,
            brandOfferingCorpus(snapshot, brief, input.prompt),
          )
        : undefined;
      const enhancerBrief = isVisual
        ? buildMediaEnhancerBrief(brief, snapshot.generationRules.video)
        : undefined;
      const enhancement = await this.rewritePrompt(input, {
        enhancerBrief,
        requestedSkillSlugs,
        subjectLock,
      });
      const {
        result,
        negativePrompt,
        structuredPrompt,
        slotProvenance,
        vocabulary,
      } = enhancement;
      stage = 'response';
      const isMusic = input.contentType === 'music';
      // Kept apart from the prompt: only the music model chosen later knows how
      // much of it fits.
      const brandSound = isMusic ? buildMusicBrandSound(brief) : '';
      // Spoken TTS scripts must never have brand guidance suffixes appended.
      const enhancedPrompt =
        input.contentType === 'voice' || isMusic
          ? result
          : buildMediaPromptFromHarness(result, brief, {
              isWordingKept: input.keepWording === true,
              ...(subjectLock ? { subjectLock } : {}),
            });
      // A music prompt carries no brand facts, so it cites none.
      const knowledgeReceipts = isMusic
        ? []
        : collectKnowledgeReceipts(selectMediaKnowledgeSources(brief));
      stage = 'receipt';
      const loaded = await this.contentHarness.listLoadedPackVersions();
      return {
        ...receipt,
        enhancedPrompt,
        ...(structuredPrompt ? { structuredPrompt } : {}),
        ...(slotProvenance ? { slotProvenance } : {}),
        ...visualVocabulary(input, {
          finalPrompt: enhancedPrompt,
          reported: vocabulary,
          slotProvenance,
          structuredPrompt,
        }),
        ...(negativePrompt ? { negativePrompt } : {}),
        ...(brandSound ? { brandSound } : {}),
        ...(enhancerBrief ? { enhancerBrief } : {}),
        wordingMode: input.keepWording ? 'kept' : 'rewritten',
        ...(contextFields.length > 0 ? { enhancerContext: contextFields } : {}),
        brandMode: mode,
        brandRevisionId: snapshot.revisionId,
        brandRevisionVersion: snapshot.revisionVersion,
        ...(knowledgeReceipts.length > 0 ? { knowledgeReceipts } : {}),
        status: 'applied',
        appliedPacks: loaded.filter((pack) =>
          brief.appliedPacks.includes(pack.id),
        ),
      };
    } catch (error: unknown) {
      // Selection and authorization errors are actionable as thrown.
      if (
        error instanceof BadRequestException ||
        error instanceof ForbiddenException
      )
        throw error;
      if (error instanceof PromptEnhancementResponseError) stage = 'response';
      await this.logEnhancementFailure(input, stage, error);
      return {
        ...receipt,
        ...visualVocabulary(input),
        isEnhancementFailed: true,
      };
    }
  }

  /**
   * The prompt text and slots for one request: the enhancer's rewrite, or with
   * `keepWording` the caller's text with the reference-role lines appended.
   */
  private async rewritePrompt(
    input: MediaPromptEnhancementInput,
    guidance: {
      enhancerBrief?: string;
      requestedSkillSlugs?: string[];
      subjectLock?: string;
    },
  ): Promise<
    Pick<
      PromptEnhancementResult,
      | 'negativePrompt'
      | 'result'
      | 'slotProvenance'
      | 'structuredPrompt'
      | 'vocabulary'
    >
  > {
    const { enhancerBrief, requestedSkillSlugs, subjectLock } = guidance;
    if (input.keepWording) {
      return {
        result: [
          input.prompt.trim(),
          formatKeptWordingLines(input.generationContext),
        ]
          .filter(Boolean)
          .join(' '),
      };
    }
    return this.promptEnhancement.enhance({
      actorUserId: input.actorUserId,
      organizationId: input.organizationId,
      brandId: input.brandId,
      userPrompt:
        input.contentType === 'voice' ? input.prompt : input.prompt.trim(),
      ...(subjectLock ? { subjectRule: subjectLock } : {}),
      ...(enhancerBrief ? { brandBrief: enhancerBrief } : {}),
      ...(input.creativeDirection
        ? { creativeDirection: input.creativeDirection }
        : {}),
      ...(input.generationContext
        ? { generationContext: input.generationContext }
        : {}),
      ...(input.lockedSlots ? { lockedSlots: input.lockedSlots } : {}),
      ...(input.hasAudio !== undefined ? { hasAudio: input.hasAudio } : {}),
      ...(input.supportsExpressionTags !== undefined
        ? { supportsExpressionTags: input.supportsExpressionTags }
        : {}),
      structuredOutput: true,
      promptId: input.promptId,
      ...(requestedSkillSlugs ? { requestedSkillSlugs } : {}),
      model: input.model,
      contentType: input.contentType,
    });
  }

  private async logEnhancementFailure(
    input: MediaPromptEnhancementInput,
    stage: MediaPromptEnhancementStage,
    error: unknown,
  ): Promise<void> {
    const failure = {
      contentType: input.contentType,
      model: await this.promptEnhancement
        .resolveModel()
        .catch(() => 'unresolved'),
      stage,
      ...describeEnhancementError(error),
      ...(error instanceof BrandIdentityIntegrityError
        ? {
            integrityDetail: error.detail,
            integrityReason: error.reason,
          }
        : {}),
    };
    const message =
      'Media prompt brand enhancement failed; generating with the original prompt';
    if (stage === 'provider') this.logger.error(message, undefined, failure);
    else this.logger.warn(message, failure);
  }

  /**
   * The brand the generation is pinned to: an approved revision when one
   * exists, otherwise the brand's live draft, provisionally. The snapshot is
   * captured through the same seam the text route uses.
   */
  private async resolveBrandIdentity(
    input: MediaPromptEnhancementInput,
  ): Promise<{
    mode: Exclude<GenerationBrandMode, 'raw'>;
    snapshot: BrandIdentitySnapshotV1;
  }> {
    const resolution = await this.modes.resolve(
      {
        userId: input.actorUserId,
        organizationId: input.organizationId,
        isApiKey: input.isApiKey,
        apiKeyId: input.apiKeyId,
        scopes: input.scopes,
      },
      input.brandId,
    );
    const actor: BrandedGenerationActorV1 = {
      organizationId: input.organizationId,
      brandId: input.brandId,
      actorId: input.actorUserId,
      ...(input.isApiKey ? { isApiKey: true } : {}),
      ...(input.apiKeyId ? { apiKeyId: input.apiKeyId } : {}),
      ...(input.scopes ? { scopes: input.scopes } : {}),
    };
    const snapshot =
      resolution.mode === 'approved_brand'
        ? await this.snapshots.preview(actor)
        : await this.snapshots.previewProvisional(
            actor,
            resolution.draftRevisionId,
          );
    return { mode: resolution.mode, snapshot };
  }
}
