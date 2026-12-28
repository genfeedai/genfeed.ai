import { randomUUID } from 'node:crypto';
import { HeldVideoRenderService } from '@api/collections/content-runs/services/held-video-render.service';
import type {
  HeldVideoRenderOutcome,
  HeldVideoRenderScope,
} from '@api/collections/content-runs/services/held-video-render.types';
import { parseStoryboardInput } from '@api/collections/content-runs/services/parse-storyboard-input';
import { storyboardConfigHash } from '@api/collections/content-runs/services/storyboard-config-hash';
import {
  type StoryboardStoredRunConfig,
  storyboardStoredRunConfigSchema,
} from '@api/collections/content-runs/services/storyboard-imported-run-state.schema';
import { StoryboardRunCapabilitiesService } from '@api/collections/content-runs/services/storyboard-run-capabilities.service';
import {
  projectStoryboardRun,
  StoryboardRunStoreService,
} from '@api/collections/content-runs/services/storyboard-run-store.service';
import {
  type RenderLine,
  type StageModel,
  shotRenderLine,
  shotRenderStageModel,
  videoCapability,
} from '@api/collections/content-runs/services/storyboard-shot-render-lines';
import {
  appendShotRenderOperations,
  isLiveShotRenderOperation,
  latestShotRender,
  type ShotRenderOperation,
  shotRenderInputFingerprint,
} from '@api/collections/content-runs/services/storyboard-shot-render-state';
import { StoryboardSourceService } from '@api/collections/content-runs/services/storyboard-source.service';
import { ModelsService } from '@api/collections/models/services/models.service';
import { AgentGenerationEstimateService } from '@api/services/router/agent-generation-estimate.service';
import {
  isStoryboardSlideshow,
  type StoryboardShot,
} from '@genfeedai/contracts/api-types/contracts/storyboard-plan.contract';
import type { StoryboardRun } from '@genfeedai/contracts/api-types/contracts/storyboard-run.contract';
import {
  quoteStoryboardShotRendersSchema,
  STORYBOARD_SHOT_RENDER_SOURCE_ACTION_PREFIX,
  type StoryboardShotRenderQuote,
  type StoryboardShotRenderStage,
  startStoryboardShotRendersSchema,
  storyboardShotRenderQuoteSchema,
} from '@genfeedai/contracts/api-types/contracts/storyboard-shot-render.contract';
import { resolveAgentGenerationDimensions } from '@genfeedai/contracts/constants';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';

const MUTATION_ATTEMPTS = 5;

/** Names a shot render's hold, charge and error codes for the shared billing. */
function renderScope(
  organizationId: string,
  brandId: string,
  runId: string,
  operation: ShotRenderOperation,
): HeldVideoRenderScope {
  return {
    organizationId,
    brandId,
    runId,
    sourceActionId: `${STORYBOARD_SHOT_RENDER_SOURCE_ACTION_PREFIX}${runId}-${operation.operationId}`,
    chargeDescription:
      operation.stage === 'draft'
        ? 'Storyboard shot draft render'
        : 'Storyboard shot final render',
    errorCodePrefix: 'STORYBOARD_RENDER',
    operationTag: 'storyboard-shot-render',
  };
}

/**
 * Draft and final video renders for the shots of an approved storyboard
 * (#9618). A draft runs on the final model's cheaper catalog sibling, or on
 * the final model at its lowest resolution and the shortest length that
 * holds the shot's cuts, with no audio. A final of a shot with a current draft promotes that draft: same
 * prompt, same references, full settings. Each render is quoted, its credits
 * held by the video pipeline, and settled here only once it renders.
 */
@Traced()
@Injectable()
export class StoryboardShotRendersService {
  constructor(
    private readonly held: HeldVideoRenderService,
    private readonly store: StoryboardRunStoreService,
    private readonly source: StoryboardSourceService,
    private readonly capabilities: StoryboardRunCapabilitiesService,
    private readonly models: ModelsService,
    private readonly estimate: AgentGenerationEstimateService,
  ) {}

  async quote(
    organizationId: string,
    brandId: string,
    runId: string,
    body: unknown,
  ): Promise<StoryboardShotRenderQuote> {
    const input = parseStoryboardInput(quoteStoryboardShotRendersSchema, body);
    const { config } = await this.store.read(
      organizationId,
      brandId,
      runId,
      input.expectedRevision,
    );
    const { quote } = await this.buildQuote(
      organizationId,
      brandId,
      runId,
      config,
      input.stage,
      input.shotIds,
    );
    return quote;
  }

  async start(
    organizationId: string,
    brandId: string,
    runId: string,
    userId: string,
    body: unknown,
  ): Promise<StoryboardRun> {
    const input = parseStoryboardInput(startStoryboardShotRendersSchema, body);
    const { config } = await this.store.read(
      organizationId,
      brandId,
      runId,
      input.expectedRevision,
    );
    const { quote, lines, model } = await this.buildQuote(
      organizationId,
      brandId,
      runId,
      config,
      input.stage,
      input.shotIds,
    );
    if (quote.inputHash !== input.inputHash)
      throw new ConflictException(
        'The storyboard or the render price changed. Review the new quote.',
      );
    await this.source.validatePlanAssets(organizationId, brandId, config.plan);
    const now = new Date().toISOString();
    const operations: ShotRenderOperation[] = lines.map((line) => ({
      version: 1,
      operationId: randomUUID(),
      shotId: line.shotId,
      stage: input.stage,
      actorUserId: userId,
      modelKey: model.modelKey,
      credits: line.credits,
      billingMode: quote.billingMode,
      inputFingerprint: line.inputFingerprint,
      prompt: line.prompt,
      referenceAssetIds: line.referenceAssetIds,
      aspectRatio: config.plan.format,
      durationSeconds: line.durationSeconds,
      ...(model.resolution ? { resolution: model.resolution } : {}),
      isAudioEnabled: model.audio.isEnabled,
      ...(line.promotedFromOperationId
        ? { promotedFromOperationId: line.promotedFromOperationId }
        : {}),
      createdAt: now,
      updatedAt: now,
      state: 'pending',
      billing: 'none',
    }));
    await this.mutate(organizationId, brandId, runId, (current) => {
      // The quote was bound to this exact revision and these render inputs.
      // A still can land without a new revision, so compare the inputs too.
      const shots = new Map(current.plan.shots.map((shot) => [shot.id, shot]));
      if (
        current.revision !== quote.revision ||
        lines.some((line) => {
          const shot = shots.get(line.shotId);
          return (
            !shot ||
            shotRenderInputFingerprint(current.plan, shot, input.stage) !==
              line.inputFingerprint
          );
        })
      )
        throw new ConflictException(
          'The storyboard changed. Review the new quote.',
        );
      const ids = new Set(lines.map((line) => line.shotId));
      if (
        (current.shotRenderOperations ?? []).some(
          (op) =>
            ids.has(op.shotId) &&
            op.stage === input.stage &&
            isLiveShotRenderOperation(op),
        )
      )
        throw new ConflictException(
          'A render for one of these shots is already running.',
        );
      return storyboardStoredRunConfigSchema.parse({
        ...current,
        shotRenderOperations: appendShotRenderOperations(
          current.shotRenderOperations ?? [],
          operations,
          new Set(current.plan.shots.map((shot) => shot.id)),
        ),
      });
    });
    // One at a time: each dispatch records its placeholder and hold in the
    // same run document, so parallel writers would only contend.
    for (const operation of operations)
      await this.dispatch(organizationId, brandId, runId, operation, model);
    return this.reconcile(organizationId, brandId, runId);
  }

  /**
   * Records finished renders: a rendered clip is charged once, a failed or
   * abandoned one is refunded. Safe to call repeatedly; clients poll it while
   * any shot is rendering.
   */
  async reconcile(
    organizationId: string,
    brandId: string,
    runId: string,
  ): Promise<StoryboardRun> {
    const { config, record } = await this.store.read(
      organizationId,
      brandId,
      runId,
    );
    const live = (config.shotRenderOperations ?? []).filter(
      isLiveShotRenderOperation,
    );
    const outcomes = new Map<string, HeldVideoRenderOutcome>();
    for (const operation of live) {
      const outcome = await this.held.observe(
        renderScope(organizationId, brandId, runId, operation),
        operation,
      );
      if (outcome) outcomes.set(operation.operationId, outcome);
    }
    if (!outcomes.size) return projectStoryboardRun(record);
    return this.mutate(organizationId, brandId, runId, (current) =>
      this.applyOutcomes(current, outcomes),
    );
  }

  private async buildQuote(
    organizationId: string,
    brandId: string,
    runId: string,
    config: StoryboardStoredRunConfig,
    stage: StoryboardShotRenderStage,
    shotIds?: readonly string[],
  ): Promise<{
    quote: StoryboardShotRenderQuote;
    lines: RenderLine[];
    model: StageModel;
  }> {
    const { plan } = config;
    if (plan.longForm || isStoryboardSlideshow(plan) || config.scenePipeline)
      throw new BadRequestException(
        'Only a short storyboard video renders its shots one by one.',
      );
    if (config.approvedRevision !== config.revision)
      throw new ConflictException(
        'Approve the storyboard before rendering its shots.',
      );
    const journal = config.shotRenderOperations ?? [];
    const isCurrent = (
      shot: StoryboardShot,
      op: ShotRenderOperation | undefined,
    ) =>
      Boolean(op) &&
      op?.state !== 'failed' &&
      // A final that failed QA needs a new render (#9621).
      op?.qa?.state !== 'failed' &&
      op?.inputFingerprint === shotRenderInputFingerprint(plan, shot, stage);
    const targets = shotIds
      ? shotIds.map((id) => {
          const shot = plan.shots.find((candidate) => candidate.id === id);
          if (!shot) throw new BadRequestException(`Shot ${id} not found.`);
          return shot;
        })
      : plan.shots.filter(
          (shot) => !isCurrent(shot, latestShotRender(journal, shot.id, stage)),
        );
    if (!targets.length)
      throw new BadRequestException(
        stage === 'draft'
          ? 'Every shot already has a current draft.'
          : 'Every shot already has a current final render.',
      );
    for (const shot of targets) {
      if (!shot.action.trim() || !shot.durationSeconds)
        throw new BadRequestException(
          `Describe shot ${shot.ordinal} and set its length before rendering it.`,
        );
      const latest = latestShotRender(journal, shot.id, stage);
      if (latest && isLiveShotRenderOperation(latest))
        throw new ConflictException(
          `Shot ${shot.ordinal} is already rendering.`,
        );
    }
    const model = await this.resolveStageModel(
      organizationId,
      brandId,
      runId,
      config,
      stage,
    );
    const billingMode = await this.held.billingMode(
      organizationId,
      model.modelKey,
      model.provider,
    );
    // Prices follow the clip length and the number of references.
    const priced = new Map<string, number>();
    const lines: RenderLine[] = [];
    for (const shot of targets) {
      const line = shotRenderLine(config, shot, stage, model);
      const priceKey = `${line.durationSeconds}:${line.referenceAssetIds.length}`;
      let credits = priced.get(priceKey);
      if (credits === undefined) {
        credits =
          billingMode === 'byok'
            ? 0
            : await this.price(organizationId, config, model, line);
        priced.set(priceKey, credits);
      }
      lines.push({ ...line, credits });
    }
    const quote = storyboardShotRenderQuoteSchema.parse({
      revision: config.revision,
      stage,
      modelKey: model.modelKey,
      billingMode,
      inputHash: storyboardConfigHash({
        revision: config.revision,
        stage,
        modelKey: model.modelKey,
        billingMode,
        resolution: model.resolution,
        audio: model.audio,
        lines,
      }),
      items: lines.map((line) => ({
        shotId: line.shotId,
        credits: line.credits,
        durationSeconds: line.durationSeconds,
        ...(line.promotedFromOperationId
          ? { promotedFromOperationId: line.promotedFromOperationId }
          : {}),
      })),
      total: lines.reduce((sum, line) => sum + line.credits, 0),
    });
    return { quote, lines, model };
  }

  /**
   * The prompt, references and length of one shot at one stage. A final that
   * follows a current, rendered draft reuses that draft's prompt and
   * references exactly.
   */
  /**
   * The final model is the storyboard's own video model. The draft model is
   * its first catalog sibling on offer to this organization, else the final
   * model itself.
   */
  private async resolveStageModel(
    organizationId: string,
    brandId: string,
    runId: string,
    config: StoryboardStoredRunConfig,
    stage: StoryboardShotRenderStage,
  ): Promise<StageModel> {
    const capabilities = await this.capabilities.resolve(
      organizationId,
      brandId,
      runId,
      config,
    );
    const effective = capabilities.effectiveModel;
    if (capabilities.status !== 'available' || !effective)
      throw new ConflictException(
        'The storyboard video model is unavailable. Choose another model in the plan.',
      );
    const finalRow = await this.models.findOne({
      key: effective.key,
      organizationId,
      isDeleted: false,
    });
    const finalCapability = videoCapability(finalRow);
    if (!finalRow || !finalCapability)
      throw new ConflictException(
        'The storyboard video model has no capabilities in the catalog.',
      );
    if (stage === 'final')
      return shotRenderStageModel(
        stage,
        effective.key,
        String(finalRow.provider),
        finalCapability,
        effective.supportedDurationsSeconds,
        finalCapability,
      );
    const sibling = (finalCapability.draftModelKeys ?? [])
      .map((key) =>
        capabilities.eligibleModels.find((model) => model.key === key),
      )
      .find((model) => model !== undefined);
    if (sibling) {
      const row = await this.models.findOne({
        key: sibling.key,
        organizationId,
        isDeleted: false,
      });
      const capability = videoCapability(row);
      if (row && capability)
        return shotRenderStageModel(
          stage,
          sibling.key,
          String(row.provider),
          capability,
          sibling.supportedDurationsSeconds,
          finalCapability,
        );
    }
    return shotRenderStageModel(
      stage,
      effective.key,
      String(finalRow.provider),
      finalCapability,
      effective.supportedDurationsSeconds,
      finalCapability,
    );
  }

  private async price(
    organizationId: string,
    config: StoryboardStoredRunConfig,
    model: StageModel,
    line: Pick<RenderLine, 'prompt' | 'durationSeconds' | 'referenceAssetIds'>,
  ): Promise<number> {
    const estimate = await this.estimate.estimate({
      organizationId,
      category: 'video',
      modelKey: model.modelKey,
      prompt: line.prompt,
      aspectRatio: config.plan.format,
      dimensions: resolveAgentGenerationDimensions(config.plan.format),
      duration: line.durationSeconds,
      // Stand-ins: a price depends on how many references there are, never
      // on which ones.
      ...(line.referenceAssetIds.length
        ? {
            referenceUrls: line.referenceAssetIds.map(
              (_id, index) => `https://quote.invalid/reference-${index}.png`,
            ),
          }
        : {}),
      ...(model.resolution ? { resolution: model.resolution } : {}),
      ...(model.audio.hasToggle
        ? { isAudioEnabled: model.audio.isEnabled }
        : {}),
      outputs: 1,
    });
    if (
      !estimate.isAvailable ||
      estimate.credits === null ||
      estimate.modelKey !== model.modelKey
    )
      throw new ConflictException(
        'The render model is unavailable or has no valid price.',
      );
    return estimate.credits;
  }

  private async dispatch(
    organizationId: string,
    brandId: string,
    runId: string,
    operation: ShotRenderOperation,
    model: StageModel,
  ): Promise<void> {
    await this.held.dispatch(
      renderScope(organizationId, brandId, runId, operation),
      operation,
      {
        model: operation.modelKey,
        ...resolveAgentGenerationDimensions(operation.aspectRatio),
        duration: operation.durationSeconds,
        ...(operation.resolution ? { resolution: operation.resolution } : {}),
        ...(model.audio.hasToggle
          ? { isAudioEnabled: operation.isAudioEnabled }
          : {}),
        isDraft: operation.stage === 'draft',
        references: operation.referenceAssetIds,
        text: operation.prompt,
      },
      {
        patch: (patch) =>
          this.patch(organizationId, brandId, runId, operation, patch),
        readReservationId: async () =>
          (
            await this.findOperation(
              organizationId,
              brandId,
              runId,
              operation.operationId,
            )
          )?.reservationId,
        fail: async (outcome) => {
          await this.mutate(organizationId, brandId, runId, (current) =>
            this.applyOutcomes(
              current,
              new Map([[operation.operationId, outcome]]),
            ),
          );
        },
      },
    );
  }

  /** Records outcomes on live operations only, so a finished one never changes. */
  private applyOutcomes(
    current: StoryboardStoredRunConfig,
    outcomes: ReadonlyMap<string, HeldVideoRenderOutcome>,
  ): StoryboardStoredRunConfig {
    const journal = current.shotRenderOperations ?? [];
    if (
      !journal.some(
        (op) => isLiveShotRenderOperation(op) && outcomes.has(op.operationId),
      )
    )
      return current;
    const updatedAt = new Date().toISOString();
    return storyboardStoredRunConfigSchema.parse({
      ...current,
      shotRenderOperations: journal.map((op) => {
        const outcome = outcomes.get(op.operationId);
        return outcome && isLiveShotRenderOperation(op)
          ? { ...op, ...outcome, updatedAt }
          : op;
      }),
    });
  }

  private async findOperation(
    organizationId: string,
    brandId: string,
    runId: string,
    operationId: string,
  ): Promise<ShotRenderOperation | undefined> {
    const { config } = await this.store.read(organizationId, brandId, runId);
    return config.shotRenderOperations?.find(
      (op) => op.operationId === operationId,
    );
  }

  private async patch(
    organizationId: string,
    brandId: string,
    runId: string,
    operation: ShotRenderOperation,
    patch: Partial<
      Pick<
        ShotRenderOperation,
        'assetId' | 'reservationId' | 'state' | 'billing'
      >
    >,
  ) {
    await this.mutate(organizationId, brandId, runId, (current) => ({
      ...current,
      shotRenderOperations: (current.shotRenderOperations ?? []).map((op) =>
        op.operationId === operation.operationId &&
        isLiveShotRenderOperation(op)
          ? { ...op, ...patch, updatedAt: new Date().toISOString() }
          : op,
      ),
    }));
  }

  /** Compare-and-set on the whole run document, retried on concurrent writes. */
  private async mutate(
    organizationId: string,
    brandId: string,
    runId: string,
    change: (
      config: StoryboardStoredRunConfig,
    ) => StoryboardStoredRunConfig | Promise<StoryboardStoredRunConfig>,
  ): Promise<StoryboardRun> {
    for (let attempt = 0; attempt < MUTATION_ATTEMPTS; attempt++) {
      const { config } = await this.store.read(organizationId, brandId, runId);
      const next = await change(config);
      try {
        return await this.store.save(
          organizationId,
          brandId,
          runId,
          config,
          next,
        );
      } catch (error: unknown) {
        if (
          !(error instanceof ConflictException) ||
          attempt === MUTATION_ATTEMPTS - 1
        )
          throw error;
      }
    }
    throw new ConflictException('The storyboard is busy. Retry shortly.');
  }
}
