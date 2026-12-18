import { PlatformSettingsService } from '@api/collections/platform-settings/services/platform-settings.service';
import { CHANNEL_VIDEO_GENERATION_SOURCE } from '@api/services/channel-video/channel-video.constants';
import { resolveVisionGateMode } from '@api/services/media-assessment/media-gate.settings';
import { MAX_VISION_ATTEMPTS } from '@api/services/media-assessment/media-vision-evaluation.service';
import {
  hasPendingArtefacts,
  MEDIA_PERCEPTION_SELECT,
  toMediaPerception,
} from '@api/services/media-perception/media-perception.record';
import { resolveMediaKind } from '@api/services/media-readiness/media-kind.util';
import {
  readBlockingDiagnostics,
  readWarningDiagnostics,
} from '@api/services/media-readiness/media-readiness.evaluator';
import { MediaReadinessService } from '@api/services/media-readiness/media-readiness.service';
import {
  captionSubjectKey,
  resolveMediaTextGateSettings,
} from '@api/services/media-text-decisions/media-text-decision.settings';
import {
  MEDIA_MODERATION_SELECT,
  toMediaModeration,
} from '@api/services/moderation/media-moderation.record';
import { resolveModerationSettings } from '@api/services/moderation/moderation.settings';
import {
  applyModerationMode,
  evaluateModerationVerdict,
} from '@api/services/moderation/moderation-verdict.util';
import { TypedDecisionService } from '@api/services/typed-decisions/typed-decision.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import type {
  MediaAssessment,
  MediaAssessmentReason,
  MediaReadinessReport,
} from '@genfeedai/contracts/api-types/contracts';
import {
  MEDIA_TEXT_ASSET_SUBJECT,
  mediaTextDecisionRecordSchema,
} from '@genfeedai/contracts/api-types/contracts';
import type { AgentPublishMediaAssessment } from '@genfeedai/contracts/api-types/contracts/agent-publish-policy.contract';
import type {
  IEvaluationData,
  IEvaluationFlags,
  IMediaAssessmentRequest,
  IMediaPerception,
  IMediaPublishGate,
  IMediaReadinessRequest,
  IPlatformFeatureSettings,
} from '@genfeedai/contracts/interfaces';
import { isGenerationEnhancementFailed } from '@genfeedai/contracts/interfaces';
import { ConfigService } from '@libs/config/config.service';
import { PrismaService } from '@libs/prisma/prisma.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

const UNDERSCORES_PATTERN = /_/g;

function captionWarning(confidence: string, summary?: string): string {
  const warning = `The caption may not match the media (${confidence}).`;
  return summary?.trim()
    ? `${warning} The media shows: ${summary.trim()}`
    : warning;
}

const CHECKS_PENDING_MESSAGE =
  'Media checks are still running for this asset; it needs review until they finish.';

const VISION_UNAVAILABLE_MESSAGE =
  'Vision review could not complete after repeated attempts; this asset needs manual review.';

/** The slice of an assessment the publish policy consumes. */
export function toPolicyMediaAssessment(
  assessment: MediaAssessment,
): AgentPublishMediaAssessment {
  return {
    isBlocking: assessment.isBlocking,
    reasons: Array.from(
      new Set(assessment.reasons.map((reason) => reason.message)),
    ),
  };
}

/** Longest derivation chain followed when looking for a failed original. */
const MAX_DERIVATION_DEPTH = 8;

/**
 * Per-post media assessment (#4881): every media gate folded into one
 * tighten-only verdict for the publish policy and the publish card.
 *
 * - readiness `error` diagnostics and persisted enhancement failures (always on) block;
 * - a moderation verdict blocks only when it was classified in `live`
 *   (a shadow verdict is never flagged by construction);
 * - vision flags block only while the vision gate mode is `live`;
 * - an asset without settled perception is reported as pending, never as
 *   clean and never as blocking.
 *
 * Reads persisted results only — no classifier or model runs on the publish
 * path. With classifier gates off, only readiness errors and enhancement
 * failures can add reasons.
 */
@Traced()
@Injectable()
export class MediaAssessmentService implements IMediaPublishGate {
  constructor(
    private readonly prisma: PrismaService,
    private readonly mediaReadinessService: MediaReadinessService,
    private readonly configService: ConfigService,
    private readonly typedDecisionService: TypedDecisionService,
    private readonly platformSettingsService: PlatformSettingsService,
  ) {}

  evaluatePublishReadiness(
    request: IMediaReadinessRequest,
  ): Promise<MediaReadinessReport> {
    return this.mediaReadinessService.evaluatePublishReadiness(request);
  }

  async assessPublishMedia(
    request: IMediaAssessmentRequest,
  ): Promise<MediaAssessment> {
    const assetIds = Array.from(new Set(request.assetIds)).filter(
      (assetId) => assetId.length > 0,
    );
    const reasons: MediaAssessmentReason[] = [];
    const warnings: MediaAssessmentReason[] = [];
    if (assetIds.length === 0) {
      return {
        isBlocking: false,
        isPerceptionPending: false,
        reasons,
        warnings,
      };
    }

    if (request.platforms.length > 0) {
      const report = await this.mediaReadinessService.evaluatePublishReadiness({
        ...request,
        assetIds,
      });
      for (const diagnostic of readBlockingDiagnostics(report)) {
        reasons.push({
          assetId: diagnostic.assetId,
          code: `readiness:${diagnostic.property}`,
          message: diagnostic.message,
          source: 'readiness',
        });
      }
      for (const diagnostic of readWarningDiagnostics(report)) {
        warnings.push({
          assetId: diagnostic.assetId,
          code: `readiness:${diagnostic.property}`,
          message: diagnostic.message,
          source: 'readiness',
        });
      }
    }

    // Classifier gates only apply to media; a text or source ingredient is
    // never perceived and must not read as "checks pending".
    const mediaAssetIds = await this.collectGenerationFailuresAndMediaAssets(
      request.organizationId,
      assetIds,
      reasons,
    );
    const unchecked = new Set<string>();
    const perceptions = new Map<string, IMediaPerception>();
    // One read per assessment, so every gate judges the same switches.
    const { isResolved, settings } =
      await this.platformSettingsService.getFeatureSettingsState();
    if (!isResolved) {
      // The gate switches were never read (database down since boot): the
      // stand-in has gates off or in shadow, so fail closed — every media
      // asset is held for review until the switches resolve.
      for (const assetId of mediaAssetIds) {
        unchecked.add(assetId);
      }
    }
    const isPerceptionPending = await this.collectPerceptionAndVision(
      request.organizationId,
      mediaAssetIds,
      reasons,
      unchecked,
      perceptions,
      settings,
    );
    await this.collectModeration(
      request.organizationId,
      mediaAssetIds,
      reasons,
      unchecked,
      settings,
    );
    await this.collectTextDecisions(
      request.organizationId,
      mediaAssetIds,
      request.caption,
      perceptions,
      reasons,
      warnings,
      unchecked,
      settings,
    );
    for (const assetId of unchecked) {
      reasons.push({
        assetId,
        code: 'perception:checks_pending',
        message: CHECKS_PENDING_MESSAGE,
        source: 'perception',
      });
    }

    return {
      isBlocking: reasons.length > 0,
      isPerceptionPending,
      reasons,
      warnings,
    };
  }

  private async collectModeration(
    organizationId: string,
    assetIds: readonly string[],
    reasons: MediaAssessmentReason[],
    unchecked: Set<string>,
    featureSettings: IPlatformFeatureSettings,
  ): Promise<void> {
    const settings = resolveModerationSettings(featureSettings);
    if (settings.mode === 'off') {
      return;
    }
    const isClassifierLive =
      settings.mode === 'live' &&
      settings.provider !== 'none' &&
      String(this.configService.get('OPENAI_API_KEY') ?? '').trim().length > 0;
    const rows = await this.prisma.mediaModeration.findMany({
      select: MEDIA_MODERATION_SELECT,
      where: scopedWhere(organizationId, {
        ingredientId: { in: [...assetIds] },
      }),
    });
    if (isClassifierLive) {
      const moderated = new Set(rows.map((row) => row.ingredientId));
      for (const assetId of assetIds) {
        if (!moderated.has(assetId)) {
          unchecked.add(assetId);
        }
      }
    }
    for (const row of rows) {
      const moderation = toMediaModeration(row);
      if (!moderation) {
        continue;
      }
      // Stored scores under today's mode and thresholds: a verdict persisted
      // during shadow, or under older thresholds, is never trusted as-is.
      const verdict = applyModerationMode(
        evaluateModerationVerdict(moderation.inputs, settings.thresholds),
        settings.mode,
      );
      if (!verdict.isFlagged) {
        continue;
      }
      for (const category of verdict.flaggedCategories) {
        const top = verdict.triggers
          .filter((trigger) => trigger.category === category)
          .sort((a, b) => b.confidence - a.confidence)[0];
        const where =
          top?.frameIndex !== null && top?.frameIndex !== undefined
            ? `frame ${top.frameIndex + 1}`
            : (top?.source ?? 'asset');
        reasons.push({
          assetId: row.ingredientId,
          code: `moderation:${category}`,
          message: `Moderation flagged ${category.replace('_', ' ')} (${Math.round((top?.confidence ?? 0) * 100)}% on ${where}).`,
          source: 'moderation',
        });
      }
    }
  }

  /**
   * Text decisions on perception output (#4882). In `live`, a confident
   * `false` on brand safety or on-brand forces review, and an asset without
   * its asset-level decision yet is unchecked; a confident caption
   * inconsistency is only ever a warning. A row over other bytes than the
   * asset's current perception, or one that no longer parses, counts as no
   * decision.
   *
   * With no typed-decision provider bound, missing decisions are not marked
   * unchecked — nothing could ever decide them, so fail-closed would hold
   * every asset forever — but persisted confident flags still apply, so a
   * kill switch or a settings-read blip never loosens the gate.
   */
  private async collectTextDecisions(
    organizationId: string,
    assetIds: readonly string[],
    caption: string | undefined,
    perceptions: ReadonlyMap<string, IMediaPerception>,
    reasons: MediaAssessmentReason[],
    warnings: MediaAssessmentReason[],
    unchecked: Set<string>,
    featureSettings: IPlatformFeatureSettings,
  ): Promise<void> {
    const settings = resolveMediaTextGateSettings(featureSettings);
    if (settings.mode !== 'live') {
      return;
    }
    const subjectKeys = [MEDIA_TEXT_ASSET_SUBJECT];
    const captionKey = caption?.trim() ? captionSubjectKey(caption) : null;
    if (captionKey) {
      subjectKeys.push(captionKey);
    }
    const rows = await this.prisma.mediaTextDecision.findMany({
      select: {
        assetHash: true,
        decisions: true,
        ingredientId: true,
        mode: true,
        subjectKey: true,
      },
      where: scopedWhere(organizationId, {
        ingredientId: { in: [...assetIds] },
        subjectKey: { in: subjectKeys },
      }),
    });
    const current = rows.flatMap((row) => {
      const record = mediaTextDecisionRecordSchema.safeParse(row);
      if (
        !record.success ||
        row.assetHash !== perceptions.get(row.ingredientId)?.assetHash
      ) {
        return [];
      }
      return [{ decisions: record.data.decisions, row }];
    });
    if (await this.typedDecisionService.isProviderBound()) {
      const decidedAssets = new Set(
        current
          .filter(({ row }) => row.subjectKey === MEDIA_TEXT_ASSET_SUBJECT)
          .map(({ row }) => row.ingredientId),
      );
      for (const assetId of assetIds) {
        if (!decidedAssets.has(assetId)) {
          unchecked.add(assetId);
        }
      }
    }
    for (const { decisions, row } of current) {
      for (const decision of decisions) {
        if (decision.value || decision.confidence < settings.minConfidence) {
          continue;
        }
        const origin =
          decision.source === 'transcript' ? 'transcript' : 'scene description';
        const confidence = `${Math.round(decision.confidence * 100)}%`;
        if (decision.name === 'isBrandSafe') {
          reasons.push({
            assetId: row.ingredientId,
            code: 'text:not_brand_safe',
            message: `The ${origin} was judged not brand-safe (${confidence}).`,
            source: decision.source,
          });
        } else if (decision.name === 'isOnBrand') {
          reasons.push({
            assetId: row.ingredientId,
            code: 'text:off_brand',
            message: `The ${origin} was judged off-brand (${confidence}).`,
            source: decision.source,
          });
        } else if (row.subjectKey === captionKey) {
          warnings.push({
            assetId: row.ingredientId,
            code: 'text:caption_inconsistent',
            message: captionWarning(
              confidence,
              perceptions.get(row.ingredientId)?.description?.summary,
            ),
            source: 'description',
          });
        }
      }
    }
  }

  private async collectGenerationFailuresAndMediaAssets(
    organizationId: string,
    assetIds: readonly string[],
    reasons: MediaAssessmentReason[],
  ): Promise<string[]> {
    const rows = await this.prisma.ingredient.findMany({
      select: {
        category: true,
        generationHarness: true,
        generationSource: true,
        id: true,
        parentId: true,
      },
      where: scopedWhere(organizationId, { id: { in: [...assetIds] } }),
    });
    const flaggedAncestors = await this.findEnhancementFailedAncestors(
      organizationId,
      rows,
    );
    for (const row of rows) {
      const isDerivedFromFailure = flaggedAncestors.has(row.id);
      if (isGenerationEnhancementFailed(row.generationHarness)) {
        reasons.push({
          assetId: row.id,
          code: 'generation:enhancement_failed',
          message:
            'Brand enhancement failed for this asset; automatic publishing is blocked. Regenerate it or approve publishing in the app after reviewing it.',
          source: 'generation',
        });
      } else if (isDerivedFromFailure) {
        reasons.push({
          assetId: row.id,
          code: 'generation:enhancement_failed',
          message:
            'Brand enhancement failed for the asset this one was derived from; automatic publishing is blocked. Regenerate the original or approve publishing in the app after reviewing it.',
          source: 'generation',
        });
      }
    }
    // A channel copy is the same video re-encoded, so the original's assessment
    // is the one that covers it.
    return [
      ...new Set(
        rows
          .filter((row) => resolveMediaKind(row.category) !== null)
          .map((row) =>
            row.generationSource === CHANNEL_VIDEO_GENERATION_SOURCE
              ? (row.parentId ?? row.id)
              : row.id,
          ),
      ),
    ];
  }

  /**
   * Derived assets (upscale, resize, reframe, lip-sync, effects) are created
   * with a `parentId` and carry no generation receipt of their own, so an
   * unbranded original would otherwise publish once it had been post-processed.
   * Walks each asset's parent chain, bounded, and returns the ids of the
   * requested assets with a failed-enhancement ancestor.
   */
  private async findEnhancementFailedAncestors(
    organizationId: string,
    rows: ReadonlyArray<{ id: string; parentId?: string | null }>,
  ): Promise<Set<string>> {
    const flagged = new Set<string>();
    // Requested asset id -> the ancestor currently being inspected.
    let frontier = new Map<string, string>();
    for (const row of rows) {
      if (row.parentId) frontier.set(row.id, row.parentId);
    }
    const visited = new Set<string>(rows.map((row) => row.id));
    for (
      let depth = 0;
      depth < MAX_DERIVATION_DEPTH && frontier.size > 0;
      depth += 1
    ) {
      const parentIds = Array.from(new Set(frontier.values())).filter(
        (id) => !visited.has(id),
      );
      if (parentIds.length === 0) break;
      for (const id of parentIds) visited.add(id);
      const parents = await this.prisma.ingredient.findMany({
        select: { generationHarness: true, id: true, parentId: true },
        where: scopedWhere(organizationId, { id: { in: parentIds } }),
      });
      const byId = new Map(parents.map((parent) => [parent.id, parent]));
      const next = new Map<string, string>();
      for (const [assetId, parentId] of frontier) {
        const parent = byId.get(parentId);
        if (!parent) continue;
        if (isGenerationEnhancementFailed(parent.generationHarness)) {
          flagged.add(assetId);
        } else if (parent.parentId) {
          next.set(assetId, parent.parentId);
        }
      }
      frontier = next;
    }
    return flagged;
  }

  /**
   * Returns whether any asset is still waiting on perception. While vision is
   * `live`, an asset without settled perception or without its evaluation is
   * added to `unchecked`. Parsed perceptions are handed back in `perceptions`
   * for the text-decision reader.
   */
  private async collectPerceptionAndVision(
    organizationId: string,
    assetIds: readonly string[],
    reasons: MediaAssessmentReason[],
    unchecked: Set<string>,
    perceptions: Map<string, IMediaPerception>,
    featureSettings: IPlatformFeatureSettings,
  ): Promise<boolean> {
    const rows = await this.prisma.mediaPerception.findMany({
      select: {
        ...MEDIA_PERCEPTION_SELECT,
        visionAttempts: true,
        visionEvaluationId: true,
      },
      where: scopedWhere(organizationId, {
        ingredientId: { in: [...assetIds] },
      }),
    });
    const settled = new Set<string>();
    const evaluationByAsset = new Map<string, string>();
    const visionAttemptsByAsset = new Map<string, number>();
    const skipsVision = new Set<string>();
    for (const row of rows) {
      const perception = toMediaPerception(row);
      if (perception) {
        perceptions.set(row.ingredientId, perception);
      }
      if (perception && !hasPendingArtefacts(perception)) {
        settled.add(row.ingredientId);
      }
      visionAttemptsByAsset.set(row.ingredientId, row.visionAttempts);
      if (row.visionEvaluationId) {
        evaluationByAsset.set(row.ingredientId, row.visionEvaluationId);
      } else if (perception?.framesStatus === 'unavailable') {
        // Frames were never extracted, so vision can never run for this
        // asset; it must not be held for review on that account.
        skipsVision.add(row.ingredientId);
      }
    }

    const isVisionLive = resolveVisionGateMode(featureSettings) === 'live';
    let validEvaluationIds: ReadonlySet<string> = new Set();
    let flagsById = new Map<string, IEvaluationFlags | undefined>();
    if (isVisionLive && evaluationByAsset.size > 0) {
      const evaluations = await this.prisma.evaluation.findMany({
        select: { data: true, id: true },
        where: scopedWhere(organizationId, {
          id: { in: Array.from(new Set(evaluationByAsset.values())) },
        }),
      });
      validEvaluationIds = new Set(
        evaluations.map((evaluation) => evaluation.id),
      );
      flagsById = new Map(
        evaluations.map((evaluation) => [
          evaluation.id,
          (evaluation.data as IEvaluationData | null)?.flags,
        ]),
      );
    }

    if (isVisionLive) {
      for (const assetId of assetIds) {
        if (!settled.has(assetId)) {
          unchecked.add(assetId);
        }
        if (skipsVision.has(assetId)) {
          continue;
        }
        const evaluationId = evaluationByAsset.get(assetId);
        const hasValidEvaluation = evaluationId
          ? validEvaluationIds.has(evaluationId)
          : false;
        if (!hasValidEvaluation) {
          // No usable vision result — either it never ran, or the linked
          // evaluation no longer resolves (soft-deleted, or never existed).
          // Either way this must never read as "no flags". Classify by
          // attempt count regardless of which case it is: exhausted retries
          // get a distinct "unavailable" reason instead of the generic
          // "still running" message a dangling-but-not-yet-exhausted link
          // would otherwise be conflated with.
          if (
            (visionAttemptsByAsset.get(assetId) ?? 0) >= MAX_VISION_ATTEMPTS
          ) {
            // The sweep has given up on this asset (paid attempts
            // exhausted). It will never finish on its own, so this must not
            // read as "still running" like an ordinary in-progress check.
            reasons.push({
              assetId,
              code: 'vision:unavailable',
              message: VISION_UNAVAILABLE_MESSAGE,
              source: 'vision',
            });
          } else {
            unchecked.add(assetId);
          }
          continue;
        }
        const flags = flagsById.get(evaluationId as string);
        if (!flags?.isFlagged) {
          continue;
        }
        for (const reason of flags.reasons) {
          reasons.push({
            assetId,
            code: `vision:${reason}`,
            message: `Vision review flagged ${reason.replace(UNDERSCORES_PATTERN, ' ')} (${flags.severity}).`,
            source: 'vision',
          });
        }
      }
    }

    return assetIds.some((assetId) => !settled.has(assetId));
  }
}
