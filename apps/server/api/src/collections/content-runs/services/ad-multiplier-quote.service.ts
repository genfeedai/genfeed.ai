import {
  buildAdMultiplierEdit,
  describeAdMultiplierPlanError,
  needsEdit,
  planAdMultiplierVersions,
} from '@api/collections/content-runs/services/ad-multiplier-state';
import { HeldVideoRenderService } from '@api/collections/content-runs/services/held-video-render.service';
import { storyboardConfigHash } from '@api/collections/content-runs/services/storyboard-config-hash';
import { IngredientsService } from '@api/collections/ingredients/services/ingredients.service';
import { AvatarVideoBillingService } from '@api/collections/videos/services/avatar-video-billing.service';
import { quoteSourceVideoEdit } from '@api/collections/videos/services/source-video-edit-quote.util';
import { SOURCE_VIDEO_CATEGORIES } from '@api/collections/videos/utils/source-video-category.util';
import { VoiceChangeService } from '@api/collections/voices/services/voice-change.service';
import { scopedWhere } from '@api/index';
import { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  INGREDIENT_READY_STATUSES,
  IngredientOrigin,
  ModelProvider,
} from '@genfeedai/contracts';
import type {
  AdMultiplierAccounts,
  AdMultiplierModel,
  AdMultiplierQuote,
  AdMultiplierSelection,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { hasSourceVideoEdit, MODEL_KEYS } from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';

/** Kling 4.0 Flash edits up to 20 seconds at 720p; Kling 4.0 goes further. */
const FLASH_MAX_SECONDS = 20;
const FULL_HD_SHORT_SIDE = 1080;

/** An edit can come back slightly longer, and translations bill whole seconds. */
const TRANSLATION_MARGIN_SECONDS = 1;

/**
 * Prices a selection of avatars and languages. Nothing is reserved or started.
 * It is also where every id the caller sends is checked against the
 * organization and brand, so a start that re-quotes is checked again.
 */
@Traced()
@Injectable()
export class AdMultiplierQuoteService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ingredients: IngredientsService,
    private readonly estimate: AgentGenerationEstimateService,
    private readonly held: HeldVideoRenderService,
    private readonly avatarBilling: AvatarVideoBillingService,
    private readonly voiceChange: VoiceChangeService,
  ) {}

  async quote(
    organizationId: string,
    brandId: string,
    selection: AdMultiplierSelection,
  ): Promise<AdMultiplierQuote> {
    const planned = planAdMultiplierVersions(selection);
    const planError = describeAdMultiplierPlanError(planned.length);
    if (planError) throw new BadRequestException(planError);
    const source = await this.readSource(
      organizationId,
      brandId,
      selection.sourceVideoId,
    );
    // The voice supplier bills the organization's own account, not credits.
    for (const { voiceId } of selection.avatars)
      if (voiceId)
        await this.voiceChange.resolve(organizationId, brandId, voiceId);
    const looks = [...new Set(planned.map((version) => version.lookId))].filter(
      (lookId) => needsEdit(selection, lookId),
    );
    const edits = looks.length
      ? await this.quoteEdits(organizationId, brandId, selection, source, looks)
      : undefined;
    const translation = selection.languages.length
      ? await this.avatarBilling.quoteVideoTranslation(
          organizationId,
          source.durationSeconds + TRANSLATION_MARGIN_SECONDS,
        )
      : undefined;
    const versions = planned.map((version) => {
      const price =
        version.kind === 'edit'
          ? edits && {
              billingMode: edits.billingMode,
              credits: edits.creditsByLook.get(version.lookId) ?? 0,
            }
          : translation;
      if (!price) throw new BadRequestException('This version has no price.');
      return { ...version, ...price };
    });
    const model = edits?.model ?? null;
    return {
      model,
      versions,
      total: versions.reduce((sum, version) => sum + version.credits, 0),
      inputHash: storyboardConfigHash({ model, selection, versions }),
    };
  }

  readAccounts(organizationId: string): Promise<AdMultiplierAccounts> {
    return this.voiceChange.readAccounts(organizationId);
  }

  private async readSource(
    organizationId: string,
    brandId: string,
    sourceVideoId: string,
  ) {
    const video = await this.prisma.ingredient.findFirst({
      where: scopedWhere(organizationId, {
        brandId,
        id: sourceVideoId,
        category: { in: [...SOURCE_VIDEO_CATEGORIES] },
        status: { in: [...INGREDIENT_READY_STATUSES] },
      }),
      include: { metadata: true },
    });
    const metadata = video?.metadata;
    if (!video?.s3Key || !metadata || metadata.duration <= 0)
      throw new BadRequestException(
        'Choose a finished Library video of this brand.',
      );
    return {
      durationSeconds: metadata.duration,
      isUpload: video.origin === IngredientOrigin.UPLOADED,
      modelKey: video.modelUsed ?? metadata.model ?? undefined,
      shortSide: Math.min(metadata.width, metadata.height),
    };
  }

  /**
   * The first model that can take this video, in order: the one asked for, or
   * the one that made the original and then the two Kling editors.
   */
  private async quoteEdits(
    organizationId: string,
    brandId: string,
    selection: AdMultiplierSelection,
    source: Awaited<ReturnType<AdMultiplierQuoteService['readSource']>>,
    looks: readonly string[],
  ) {
    let refusal: unknown;
    for (const model of editModels(selection, source)) {
      try {
        const creditsByLook = new Map<string, number>();
        for (const lookId of looks) {
          const { prompt, references } = buildAdMultiplierEdit(
            selection,
            lookId,
          );
          const quote = await quoteSourceVideoEdit(
            { estimate: this.estimate, ingredients: this.ingredients },
            {
              brandId,
              model: model.modelKey,
              organizationId,
              prompt,
              references,
              resolution: model.resolution,
              sourceVideoId: selection.sourceVideoId,
              videoReferences: [],
            },
          );
          if (!quote.isAvailable || quote.credits === null)
            throw new BadRequestException(
              quote.unavailableDetail ?? 'This video model has no price now.',
            );
          creditsByLook.set(lookId, quote.credits);
        }
        const billingMode = await this.held.billingMode(
          organizationId,
          model.modelKey,
          providerOf(model.modelKey),
        );
        if (billingMode === 'byok')
          for (const lookId of looks) creditsByLook.set(lookId, 0);
        return { billingMode, creditsByLook, model };
      } catch (error: unknown) {
        // Only a refusal moves on to the next model; an outage must surface.
        if (!(error instanceof BadRequestException)) throw error;
        refusal = error;
      }
    }
    throw refusal;
  }
}

function providerOf(modelKey: string): string {
  return modelKey.startsWith('fal/')
    ? ModelProvider.FAL
    : ModelProvider.REPLICATE;
}

function editModels(
  selection: AdMultiplierSelection,
  source: {
    durationSeconds: number;
    isUpload: boolean;
    modelKey?: string;
    shortSide: number;
  },
): AdMultiplierModel[] {
  const kling = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4;
  const flash = MODEL_KEYS.REPLICATE_KWAIVGI_KLING_V4_FLASH;
  const isFullHd = source.shortSide >= FULL_HD_SHORT_SIDE;
  const model = (
    modelKey: string,
    reason: AdMultiplierModel['reason'],
  ): AdMultiplierModel => ({
    modelKey,
    reason,
    resolution: modelKey === kling && isFullHd ? '1080p' : '720p',
  });
  if (selection.modelKey) return [model(selection.modelKey, 'chosen')];
  const fallbackReason =
    source.isUpload || !source.modelKey
      ? 'original_is_upload'
      : 'original_model_cannot_edit';
  const fallbacks =
    isFullHd || source.durationSeconds > FLASH_MAX_SECONDS
      ? [kling]
      : [flash, kling];
  return [
    ...(source.modelKey && hasSourceVideoEdit(source.modelKey)
      ? [model(source.modelKey, 'same_as_original')]
      : []),
    ...fallbacks
      .filter((modelKey) => modelKey !== source.modelKey)
      .map((modelKey) => model(modelKey, fallbackReason)),
  ];
}
