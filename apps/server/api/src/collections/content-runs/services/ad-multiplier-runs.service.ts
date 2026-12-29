import { randomUUID } from 'node:crypto';
import { AdMultiplierQuoteService } from '@api/collections/content-runs/services/ad-multiplier-quote.service';
import {
  AdMultiplierRunStoreService,
  projectAdMultiplierRun,
} from '@api/collections/content-runs/services/ad-multiplier-run-store.service';
import { AdMultiplierSoundService } from '@api/collections/content-runs/services/ad-multiplier-sound.service';
import {
  type AdMultiplierOperation,
  type AdMultiplierRunScope,
  type AdMultiplierStoredConfig,
  buildAdMultiplierEdit,
  isLiveAdMultiplierOperation,
  latestAdMultiplierOperation,
  pickedVoiceId,
  resolveTranslationSource,
} from '@api/collections/content-runs/services/ad-multiplier-state';
import { HeldVideoRenderService } from '@api/collections/content-runs/services/held-video-render.service';
import type {
  HeldVideoRender,
  HeldVideoRenderScope,
} from '@api/collections/content-runs/services/held-video-render.types';
import { parseStoryboardInput } from '@api/collections/content-runs/services/parse-storyboard-input';
import { CreditsUtilsService } from '@api/collections/credits/services/credits.utils.service';
import { VideoTranslationService } from '@api/collections/videos/services/video-translation.service';
import { InsufficientCreditsException } from '@api/exceptions/business-logic.exception';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { scopedWhere } from '@api/index';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ActivitySource,
  INGREDIENT_READY_STATUSES,
  IngredientRelationKind,
} from '@genfeedai/contracts';
import {
  AD_MULTIPLIER_RUN_CONTRACT,
  AD_MULTIPLIER_SOURCE_ACTION_PREFIX,
  type AdMultiplierAccounts,
  type AdMultiplierQuote,
  type AdMultiplierRun,
  type AdMultiplierSelection,
  adMultiplierSelectionSchema,
  keepAdMultiplierVersionSchema,
  listAdMultiplierRunsSchema,
  retryAdMultiplierVersionSchema,
  startAdMultiplierSchema,
} from '@genfeedai/contracts/api-types/contracts/ad-multiplier-run.contract';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  Injectable,
} from '@nestjs/common';
import * as Sentry from '@sentry/nestjs';

/**
 * A step whose worker died is taken over after this long. Longer than the
 * slowest live step, a new voice with every retry, or it would be paid twice.
 */
const CLAIM_MS = 20 * 60_000;
const MAX_SOUND_ATTEMPTS = 3;
const TRANSLATION_HOLD_WORKLOAD_TYPE = 'ad-multiplier-translation';

function renderScope(
  scope: AdMultiplierRunScope,
  operation: AdMultiplierOperation,
): HeldVideoRenderScope {
  return {
    ...scope,
    sourceActionId: `${AD_MULTIPLIER_SOURCE_ACTION_PREFIX}${scope.runId}-${operation.id}`,
    chargeDescription: 'Ad version',
    errorCodePrefix: 'AD_VERSION',
    operationTag: 'ad-multiplier',
  };
}

function toHeldRender(operation: AdMultiplierOperation): HeldVideoRender {
  return { ...operation, operationId: operation.id };
}

function isClaimed(operation: AdMultiplierOperation): boolean {
  return Boolean(
    operation.claimedAt &&
      Date.now() - Date.parse(operation.claimedAt) < CLAIM_MS,
  );
}

/**
 * Makes several versions of one video: avatars x languages (#7928).
 *
 * A new avatar is an edit of the original with the original's sound put back.
 * A language is a translation of the finished edit, so it starts only once
 * that exists. Every version has its own hold and its own outcome: a failed one
 * is refunded and leaves the others alone. The whole maximum is held when the
 * run starts. Nothing here publishes or touches an ad account.
 *
 * The page, the agent and the connector all come through this service, and a
 * cron calls `advance` for runs nobody is watching.
 */
@Traced()
@Injectable()
export class AdMultiplierRunsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly store: AdMultiplierRunStoreService,
    private readonly quotes: AdMultiplierQuoteService,
    private readonly held: HeldVideoRenderService,
    private readonly sound: AdMultiplierSoundService,
    private readonly translations: VideoTranslationService,
    private readonly credits: CreditsUtilsService,
    private readonly logger: LoggerService,
  ) {}

  quote(
    organizationId: string,
    brandId: string,
    body: unknown,
  ): Promise<AdMultiplierQuote> {
    return this.quotes.quote(
      organizationId,
      brandId,
      parseStoryboardInput(adMultiplierSelectionSchema, body),
    );
  }

  /** The page offers languages and voices only when they can run. */
  readAccounts(organizationId: string): Promise<AdMultiplierAccounts> {
    return this.quotes.readAccounts(organizationId);
  }

  async start(
    organizationId: string,
    brandId: string,
    userId: string,
    body: unknown,
  ): Promise<AdMultiplierRun> {
    const input = parseStoryboardInput(startAdMultiplierSchema, body);
    const { selection } = input;
    // A repeated request must not be refused for credits its own run holds.
    const startedRunId = await this.store.findStarted(
      organizationId,
      brandId,
      userId,
      input,
    );
    if (startedRunId)
      return this.advance(organizationId, brandId, startedRunId);
    const quote = await this.quotes.quote(organizationId, brandId, selection);
    if (quote.inputHash !== input.inputHash)
      throw new ConflictException(
        'The video or the price changed. Review the new price.',
      );
    await this.assertAffordable(organizationId, quote.total);
    const now = new Date().toISOString();
    const operations = quote.versions.map(
      (version): AdMultiplierOperation => ({
        ...version,
        actorUserId: userId,
        billing: 'none',
        id: randomUUID(),
        isKept: false,
        state: 'pending',
        updatedAt: now,
      }),
    );
    const hasSourceSound =
      quote.model !== null &&
      (await this.sound.hasSound(
        organizationId,
        brandId,
        selection.sourceVideoId,
      ));
    if (!hasSourceSound && selection.avatars.some((avatar) => avatar.voiceId))
      throw new BadRequestException(
        'This video has no sound, so its avatars cannot get a voice.',
      );
    const { isNew, runId } = await this.store.create(organizationId, brandId, {
      contract: AD_MULTIPLIER_RUN_CONTRACT,
      clientRequestId: input.clientRequestId,
      createdByUserId: userId,
      inputHash: quote.inputHash,
      revision: 1,
      selection,
      model: quote.model,
      hasSourceSound,
      operations,
    });
    const scope = { brandId, organizationId, runId };
    if (isNew) await this.launch(scope, operations);
    return this.advance(organizationId, brandId, runId);
  }

  async get(
    organizationId: string,
    brandId: string,
    runId: string,
  ): Promise<AdMultiplierRun> {
    const { record } = await this.store.read(organizationId, brandId, runId);
    return projectAdMultiplierRun(record);
  }

  list(
    organizationId: string,
    brandId: string,
    query: unknown,
  ): Promise<AdMultiplierRun[]> {
    const { sourceVideoId } = parseStoryboardInput(
      listAdMultiplierRunsSchema,
      query,
    );
    return this.store.listForSource(organizationId, brandId, sourceVideoId);
  }

  /** Makes one version again. The earlier result, if any, stays in the Library. */
  async retry(
    organizationId: string,
    brandId: string,
    runId: string,
    versionId: string,
    userId: string,
    body: unknown,
  ): Promise<AdMultiplierRun> {
    const accepted = parseStoryboardInput(retryAdMultiplierVersionSchema, body);
    const scope = { brandId, organizationId, runId };
    const { config } = await this.store.read(organizationId, brandId, runId);
    const previous = this.requireVersion(config, versionId);
    // The run keeps its model: a retry is another take, not another recipe.
    const quote = await this.quotes.quote(organizationId, brandId, {
      ...config.selection,
      ...(config.model ? { modelKey: config.model.modelKey } : {}),
    });
    const price = quote.versions.find(
      (version) =>
        version.kind === previous.kind &&
        version.lookId === previous.lookId &&
        version.language === previous.language,
    );
    if (!price || price.credits !== accepted.credits)
      throw new ConflictException(
        `This version now costs ${price?.credits ?? 'an unknown number of'} credits. Accept the new price to retry.`,
      );
    await this.assertAffordable(organizationId, price.credits);
    const operation: AdMultiplierOperation = {
      ...price,
      actorUserId: userId,
      billing: 'none',
      id: randomUUID(),
      isKept: false,
      state: 'pending',
      updatedAt: new Date().toISOString(),
    };
    await this.store.mutate(organizationId, brandId, runId, (current) => {
      const latest = latestAdMultiplierOperation(current.operations, previous);
      if (latest && isLiveAdMultiplierOperation(latest))
        throw new ConflictException('This version is already being made.');
      if (
        operation.kind === 'translation' &&
        resolveTranslationSource(current, operation.lookId).state === 'failed'
      )
        throw new BadRequestException(
          'Retry this avatar in the original language first.',
        );
      return { ...current, operations: [...current.operations, operation] };
    });
    await this.launch(scope, [operation]);
    return this.advance(organizationId, brandId, runId);
  }

  async keep(
    organizationId: string,
    brandId: string,
    runId: string,
    versionId: string,
    body: unknown,
  ): Promise<AdMultiplierRun> {
    const { isKept } = parseStoryboardInput(
      keepAdMultiplierVersionSchema,
      body,
    );
    const { config } = await this.store.read(organizationId, brandId, runId);
    if (this.requireVersion(config, versionId).state !== 'ready')
      throw new BadRequestException('Only a finished version can be kept.');
    await this.patch(
      { brandId, organizationId, runId },
      versionId,
      { isKept },
      (operation) => operation.state === 'ready',
    );
    return this.get(organizationId, brandId, runId);
  }

  /**
   * Moves every unfinished version one step on and records what finished. Safe
   * to call repeatedly and at the same time from several places.
   */
  async advance(
    organizationId: string,
    brandId: string,
    runId: string,
  ): Promise<AdMultiplierRun> {
    const scope = { brandId, organizationId, runId };
    const { config } = await this.store.read(organizationId, brandId, runId);
    const live = config.operations.filter(isLiveAdMultiplierOperation);
    // Edits first: a translation can start in the pass that finishes its edit.
    for (const kind of ['edit', 'translation'] as const) {
      for (const { id } of live.filter(
        (operation) => operation.kind === kind,
      )) {
        try {
          await this.advanceOperation(scope, id);
        } catch (error: unknown) {
          // One stuck version must not hold up the others.
          this.reportStuck(scope, id, error);
        }
      }
    }
    return this.get(organizationId, brandId, runId);
  }

  private reportStuck(
    scope: AdMultiplierRunScope,
    versionId: string,
    error: unknown,
  ): void {
    this.logger.error('Ad version could not be advanced', error, {
      ...scope,
      versionId,
    });
    Sentry.captureException(error, {
      extra: { ...scope, versionId },
      tags: { operation: 'ad-multiplier' },
    });
  }

  private async advanceOperation(
    scope: AdMultiplierRunScope,
    id: string,
  ): Promise<void> {
    const { config } = await this.store.read(
      scope.organizationId,
      scope.brandId,
      scope.runId,
    );
    const operation = this.requireVersion(config, id);
    if (!isLiveAdMultiplierOperation(operation)) return;
    if (operation.kind === 'edit')
      await this.advanceEdit(scope, config, operation);
    else if (operation.assetId)
      await this.observeTranslation(scope, operation, operation.assetId);
    else await this.startTranslation(scope, config, operation);
  }

  private async advanceEdit(
    scope: AdMultiplierRunScope,
    config: AdMultiplierStoredConfig,
    operation: AdMultiplierOperation,
  ): Promise<void> {
    // The charge waits for the sound: without it the version is not finished.
    if (
      config.hasSourceSound &&
      !operation.isSoundRestored &&
      operation.assetId &&
      (await this.readAssetState(scope, operation.assetId)) === 'ready'
    ) {
      const restored = this.restoreSound(
        scope,
        config.selection,
        operation,
        operation.assetId,
      );
      // A new voice takes minutes, longer than a page or a tool call waits. Its
      // claim keeps others off, and a later pass charges the finished version.
      if (pickedVoiceId(config.selection, operation.lookId)) {
        restored.catch((error: unknown) =>
          this.reportStuck(scope, operation.id, error),
        );
        return;
      }
      if (!(await restored)) return;
    }
    const outcome = await this.held.observe(
      renderScope(scope, operation),
      toHeldRender(operation),
    );
    if (outcome) await this.patch(scope, operation.id, outcome);
  }

  private async restoreSound(
    scope: AdMultiplierRunScope,
    selection: AdMultiplierSelection,
    operation: AdMultiplierOperation,
    assetId: string,
  ): Promise<boolean> {
    if (!(await this.claim(scope, operation.id))) return false;
    const voiceId = pickedVoiceId(selection, operation.lookId);
    try {
      if (voiceId)
        await this.applyVoice(scope, operation, assetId, {
          sourceVideoId: selection.sourceVideoId,
          versionId: operation.id,
          voiceId,
        });
      else
        await this.sound.restore(
          scope.organizationId,
          scope.brandId,
          selection.sourceVideoId,
          assetId,
        );
      await this.patch(scope, operation.id, {
        claimedAt: undefined,
        isSoundRestored: true,
      });
      return true;
    } catch (error: unknown) {
      const soundAttempts = (operation.soundAttempts ?? 0) + 1;
      this.logger.error('Ad version sound could not be restored', error, {
        ...scope,
        soundAttempts,
        versionId: operation.id,
      });
      const outcome =
        soundAttempts >= MAX_SOUND_ATTEMPTS
          ? await this.held.reject(
              renderScope(scope, operation),
              toHeldRender(operation),
              error,
              voiceId ? 'AD_VERSION_VOICE_FAILED' : 'AD_VERSION_SOUND_FAILED',
            )
          : {};
      await this.patch(scope, operation.id, {
        ...outcome,
        claimedAt: undefined,
        soundAttempts,
      });
      return false;
    }
  }

  private async applyVoice(
    scope: AdMultiplierRunScope,
    operation: AdMultiplierOperation,
    assetId: string,
    input: { sourceVideoId: string; versionId: string; voiceId: string },
  ): Promise<void> {
    const { brandId, organizationId } = scope;
    const voicedSound =
      operation.voicedSound ??
      (await this.sound.makeVoiced(organizationId, brandId, input));
    if (!operation.voicedSound)
      await this.patch(scope, operation.id, { voicedSound });
    await this.sound.applyVoiced(organizationId, brandId, assetId, voicedSound);
  }

  private async startTranslation(
    scope: AdMultiplierRunScope,
    config: AdMultiplierStoredConfig,
    { id, language, lookId }: AdMultiplierOperation,
  ): Promise<void> {
    const source = resolveTranslationSource(config, lookId);
    if (source.state === 'waiting') return;
    if (!language || !(await this.claim(scope, id))) return;
    // Its hold may have been saved after the caller read it. No hold is saved
    // once it is claimed, so this copy has the one to let go.
    const { config: claimed } = await this.store.read(
      scope.organizationId,
      scope.brandId,
      scope.runId,
    );
    const operation = this.requireVersion(claimed, id);
    if (!source.assetId) {
      await this.failTranslation(scope, operation, 'AD_VERSION_AVATAR_FAILED');
      return;
    }
    // The translation opens its own hold, so the one kept for it is let go.
    if (operation.reservationId)
      await this.credits.releaseReservation({
        organizationId: scope.organizationId,
        reservationId: operation.reservationId,
      });
    try {
      const { videos } = await this.translations.translateVideo(
        {
          id: operation.actorUserId,
          userId: operation.actorUserId,
          organizationId: scope.organizationId,
          brandId: scope.brandId,
        },
        source.assetId,
        {
          // A worker that takes over gets the first translation, not a second.
          idempotencyKey: operation.id,
          languages: [language],
          maximumCredits: operation.credits,
          relationKind: IngredientRelationKind.DERIVATIVE,
        },
      );
      const assetId = videos[0]?.id;
      if (!assetId) throw new Error('The translation returned no video.');
      await this.patch(scope, operation.id, {
        assetId: String(assetId),
        claimedAt: undefined,
        state: 'submitted',
      });
    } catch (error: unknown) {
      this.logger.error('Ad version translation did not start', error, {
        ...scope,
        versionId: operation.id,
      });
      await this.failTranslation(
        scope,
        operation,
        'AD_VERSION_TRANSLATION_FAILED',
      );
    }
  }

  /** The translation service charges or refunds its own hold; this reads it. */
  private async observeTranslation(
    scope: AdMultiplierRunScope,
    operation: AdMultiplierOperation,
    assetId: string,
  ): Promise<void> {
    const state = await this.readAssetState(scope, assetId);
    if (state === 'running') return;
    const isPaid = operation.credits > 0;
    await this.patch(
      scope,
      operation.id,
      state === 'ready'
        ? { billing: isPaid ? 'settled' : 'none', state }
        : {
            billing: isPaid ? 'released' : 'none',
            errorCode: 'AD_VERSION_TRANSLATION_FAILED',
            state,
          },
    );
  }

  private async failTranslation(
    scope: AdMultiplierRunScope,
    operation: AdMultiplierOperation,
    errorCode: string,
  ): Promise<void> {
    if (operation.reservationId)
      await this.credits.releaseReservation({
        organizationId: scope.organizationId,
        reservationId: operation.reservationId,
      });
    await this.patch(scope, operation.id, {
      billing: operation.reservationId ? 'released' : 'none',
      claimedAt: undefined,
      errorCode,
      state: 'failed',
    });
  }

  /** Holds the translations' credits, then submits the edits under theirs. */
  private async launch(
    scope: AdMultiplierRunScope,
    operations: readonly AdMultiplierOperation[],
  ): Promise<void> {
    for (const operation of operations)
      if (operation.kind === 'translation' && operation.credits > 0)
        await this.holdTranslation(scope, operation);
    const edits = operations.filter((operation) => operation.kind === 'edit');
    if (!edits.length) return;
    const { config } = await this.store.read(
      scope.organizationId,
      scope.brandId,
      scope.runId,
    );
    // One at a time: each dispatch writes its placeholder and hold to the run.
    // Touching it first restarts its abandon clock, and skips one that a long
    // queue already gave up on.
    for (const operation of edits)
      if (await this.patch(scope, operation.id, {}))
        await this.dispatchEdit(scope, config, operation);
  }

  private async holdTranslation(
    scope: AdMultiplierRunScope,
    operation: AdMultiplierOperation,
  ): Promise<void> {
    const { sourceActionId } = renderScope(scope, operation);
    try {
      const { id } = await this.credits.reserveCredits({
        actorUserId: operation.actorUserId,
        amount: operation.credits,
        brandId: scope.brandId,
        description: 'Ad version translation',
        idempotencyKey: sourceActionId,
        organizationId: scope.organizationId,
        source: ActivitySource.VIDEO_GENERATION,
        workloadId: sourceActionId,
        workloadType: TRANSLATION_HOLD_WORKLOAD_TYPE,
      });
      const isJournaled = await this.patch(
        scope,
        operation.id,
        { billing: 'reserved', reservationId: id },
        (current) => current.state === 'pending' && !current.claimedAt,
      );
      // Another worker already started it under the translation's own hold.
      if (!isJournaled)
        await this.credits.releaseReservation({
          organizationId: scope.organizationId,
          reservationId: id,
        });
    } catch (error: unknown) {
      this.logger.error('Ad version credits could not be held', error, {
        ...scope,
        versionId: operation.id,
      });
      await this.failTranslation(scope, operation, 'AD_VERSION_CREDITS_FAILED');
    }
  }

  private async dispatchEdit(
    scope: AdMultiplierRunScope,
    config: AdMultiplierStoredConfig,
    operation: AdMultiplierOperation,
  ): Promise<void> {
    if (!config.model)
      throw new ConflictException('This run has no model for its edits.');
    const { prompt, references } = buildAdMultiplierEdit(
      config.selection,
      operation.lookId,
    );
    await this.held.dispatch(
      renderScope(scope, operation),
      toHeldRender(operation),
      {
        model: config.model.modelKey,
        references,
        resolution: config.model.resolution,
        sourceVideoId: config.selection.sourceVideoId,
        text: prompt,
      },
      {
        fail: async (outcome) => {
          await this.patch(scope, operation.id, outcome);
        },
        patch: async (patch) => {
          await this.patch(scope, operation.id, patch);
        },
        readReservationId: async () => {
          const { config: current } = await this.store.read(
            scope.organizationId,
            scope.brandId,
            scope.runId,
          );
          return this.requireVersion(current, operation.id).reservationId;
        },
      },
    );
  }

  private async readAssetState(
    scope: AdMultiplierRunScope,
    assetId: string,
  ): Promise<'failed' | 'ready' | 'running'> {
    const asset = await this.prisma.ingredient.findFirst({
      select: { status: true },
      where: scopedWhere(scope.organizationId, {
        brandId: scope.brandId,
        id: assetId,
      }),
    });
    if (!asset || asset.status === 'FAILED') return 'failed';
    return INGREDIENT_READY_STATUSES.some((status) => status === asset.status)
      ? 'ready'
      : 'running';
  }

  private claim(
    scope: AdMultiplierRunScope,
    versionId: string,
  ): Promise<boolean> {
    return this.patch(
      scope,
      versionId,
      { claimedAt: new Date().toISOString() },
      (operation) =>
        isLiveAdMultiplierOperation(operation) && !isClaimed(operation),
    );
  }

  /**
   * Writes one version. By default only while it is unfinished, so a slow
   * worker never overwrites a result that is already recorded.
   */
  private patch(
    scope: AdMultiplierRunScope,
    versionId: string,
    patch: Partial<AdMultiplierOperation>,
    isAllowed: (
      operation: AdMultiplierOperation,
    ) => boolean = isLiveAdMultiplierOperation,
  ): Promise<boolean> {
    return this.store.mutate(
      scope.organizationId,
      scope.brandId,
      scope.runId,
      (config) =>
        isAllowed(this.requireVersion(config, versionId))
          ? {
              ...config,
              operations: config.operations.map((operation) =>
                operation.id === versionId
                  ? {
                      ...operation,
                      ...patch,
                      updatedAt: new Date().toISOString(),
                    }
                  : operation,
              ),
            }
          : undefined,
    );
  }

  private requireVersion(
    config: AdMultiplierStoredConfig,
    versionId: string,
  ): AdMultiplierOperation {
    const operation = config.operations.find(({ id }) => id === versionId);
    if (!operation) throw new NotFoundException('Ad version', versionId);
    return operation;
  }

  private async assertAffordable(
    organizationId: string,
    credits: number,
  ): Promise<void> {
    if (
      credits > 0 &&
      !(await this.credits.checkOrganizationCreditsAvailable(
        organizationId,
        credits,
      ))
    )
      throw new InsufficientCreditsException(
        credits,
        await this.credits.getOrganizationCreditsBalance(organizationId),
      );
  }
}
