import { CreatePlatformSettingDto } from '@api/collections/platform-settings/dto/create-platform-setting.dto';
import { UpdatePlatformSettingDto } from '@api/collections/platform-settings/dto/update-platform-setting.dto';
import {
  PLATFORM_FEATURE_SETTINGS_CACHE_TTL_MS,
  PLATFORM_MARGIN_UPDATED_CHANNEL,
} from '@api/collections/platform-settings/platform-settings.constants';
import { BrandVisionModelCatalogService } from '@api/collections/platform-settings/services/brand-vision-model-catalog.service';
import { XMentionAccountsService } from '@api/collections/platform-settings/services/x-mention-accounts.service';
import { isTypedDecisionProviderAvailable } from '@api/services/typed-decisions/typed-decision-provider.factory';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import {
  BRAND_VISION_CAPABILITY_BY_KIND,
  type BrandVisionModelKind,
  PLATFORM_SETTING_KEY,
  type PlatformFlagKey,
  parseFeaturedWorkflowIds,
  parsePlatformFeatureSettings,
  TYPED_DECISION_PROVIDER_LABELS,
  UNRESOLVED_PLATFORM_FEATURE_SETTINGS,
} from '@genfeedai/contracts/constants';
import type {
  IPlatformFeatureSettings,
  IPlatformFeatureSettingsState,
} from '@genfeedai/contracts/interfaces';
import {
  DEFAULT_AGENT_CHAT_MARGIN_MULTIPLIER,
  DEFAULT_GENERATION_MARGIN_MULTIPLIER,
  setRuntimeAgentChatMarginMultiplier,
  setRuntimeMarginMultiplier,
} from '@genfeedai/pricing';
import { type PlatformSetting, Prisma } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { RedisService } from '@libs/redis/redis.service';
import { Traced } from '@libs/tracing/traced';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  type OnModuleInit,
} from '@nestjs/common';

/** Waits before each re-read after the boot read failed; one entry per retry. */
const BOOT_HYDRATION_RETRY_DELAYS_MS = [5_000, 30_000, 120_000] as const;

type InternalCreatePlatformSettingPayload = CreatePlatformSettingDto & {
  key: typeof PLATFORM_SETTING_KEY;
};

/**
 * Feature switches the operator may patch, each copied verbatim from the DTO
 * (the DTO has already validated it). The nullable and JSON columns need a
 * storage conversion and are handled apart.
 */
const NULLABLE_RUNTIME_KEYS = [
  'brandVisionOcrModelKey',
  'brandVisionDetectModelKey',
  'linkedinTrendSourceUrls',
  'agentContextCompressionModel',
  'elevenlabsModel',
  'discordChannelIdDeployments',
  'discordChannelIdPosts',
  'discordChannelIdStudio',
  'discordChannelIdUsers',
  'discordChannelIdModels',
  'discordChannelIdBilling',
  'discordChannelIdAlerts',
  'discordBotAvatarUrl',
  'discordWebhookNamePrefix',
  'discordWebhookReason',
  'emailFromAddress',
  'emailReplyToAddress',
  'adminRecapRecipientEmail',
] as const;

const PATCHABLE_FEATURE_KEYS = [
  'imageCompressionQuality',
  'paygFallbackCredits',
  'linkedinTrendSourceUrls',
  'agentContextCompressionModel',
  'agentContextWindowSize',
  'generationMaxTokens',
  'typedDecisionTimeoutMs',
  'trainingCreditsCost',
  'customModelCreditsCost',
  'replicateModelHardware',
  'replicateModelVisibility',
  'replicateTrainerModel',
  'replicateTargetFps',
  'replicateTargetResolution',
  'klingModel',
  'elevenlabsModel',
  'murekaModel',
  'discordChannelIdDeployments',
  'discordChannelIdPosts',
  'discordChannelIdStudio',
  'discordChannelIdUsers',
  'discordChannelIdModels',
  'discordChannelIdBilling',
  'discordChannelIdAlerts',
  'discordBotAvatarUrl',
  'discordWebhookNamePrefix',
  'discordWebhookReason',
  'emailFromAddress',
  'emailReplyToAddress',
  'adminRecapRecipientEmail',
  'agentAutoRoutingDecisionMode',
  'isAgentContextCompressionEnabled',
  'isBrandVisualAnalysisEnabled',
  'isEmailVerificationRequired',
  'isSignupInviteOnly',
  'isMediaPerceptionEnabled',
  'mediaGateVisionMode',
  'mediaPerceptionFrameCount',
  'mediaPerceptionLookbackHours',
  'mediaTextGateDecisionMode',
  'mediaTextGateMinConfidence',
  'modelDiscoveryDecisionMode',
  'modelDiscoveryMinConfidence',
  'moderationMode',
  'moderationProvider',
  'patternAnalyzerDecisionMode',
  'patternAnalyzerMinConfidence',
  'replyBotIntentDecisionMode',
  'replyBotIntentMinConfidence',
  'taskRoutingDecisionMode',
  'taskRoutingMinConfidence',
  'untrustedContentDecisionMode',
  'untrustedContentMinConfidence',
] as const satisfies readonly (keyof IPlatformFeatureSettings &
  keyof UpdatePlatformSettingDto)[];

type FeatureSettingsCacheEntry = {
  expiresAtMs: number;
  value: IPlatformFeatureSettings;
};

@Traced()
@Injectable()
export class PlatformSettingsService
  extends BaseService<
    PlatformSetting,
    CreatePlatformSettingDto,
    UpdatePlatformSettingDto
  >
  implements OnModuleInit
{
  private featureSettingsCache: FeatureSettingsCacheEntry | undefined;
  private pendingFeatureSettings:
    | Promise<IPlatformFeatureSettingsState>
    | undefined;
  /** Bumped on every write so a read already in flight cannot cache a stale row. */
  private featureSettingsGeneration = 0;

  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
    private readonly configService: ConfigService,
    private readonly brandVisionModels: BrandVisionModelCatalogService,
    private readonly xMentionAccounts: XMentionAccountsService,
    private readonly redisService: RedisService,
  ) {
    super(prisma, 'platformSetting', logger);
  }

  /**
   * Hydrate the process-scoped pricing runtimes from the persisted margin
   * multipliers on boot so API-context cost→price estimates use the
   * configured values. Generation and agent chat are hydrated independently
   * (#5172) — one failing to read never falls back to the other's default.
   * Failures are non-fatal — pricing falls back to each knob's own default.
   */
  async onModuleInit(): Promise<void> {
    try {
      const settings = await this.getSingleton();
      setRuntimeMarginMultiplier(settings.marginMultiplierGeneration);
      setRuntimeAgentChatMarginMultiplier(settings.marginMultiplierAgentChat);
      this.cacheFeatureSettings(parsePlatformFeatureSettings(settings));
    } catch (error) {
      this.logger?.warn(
        `Failed to hydrate margin multipliers on boot; using defaults ${DEFAULT_GENERATION_MARGIN_MULTIPLIER} (generation) / ${DEFAULT_AGENT_CHAT_MARGIN_MULTIPLIER} (agent chat)`,
        { error },
      );
      setRuntimeMarginMultiplier(DEFAULT_GENERATION_MARGIN_MULTIPLIER);
      setRuntimeAgentChatMarginMultiplier(DEFAULT_AGENT_CHAT_MARGIN_MULTIPLIER);
      this.scheduleBootHydrationRetry(1);
    }
    await this.subscribeToMarginUpdates();
  }

  /**
   * A boot read that fails (the database still starting, a pool timeout) left
   * the defaults in place until another task announced a margin change, which
   * may never happen. Read again a few times, further apart each time, and keep
   * the defaults if every read fails.
   */
  private scheduleBootHydrationRetry(attempt: number): void {
    if (attempt > BOOT_HYDRATION_RETRY_DELAYS_MS.length) return;
    const timer = setTimeout(
      () => {
        void this.hydrateAfterBootFailure(attempt);
      },
      BOOT_HYDRATION_RETRY_DELAYS_MS[attempt - 1],
    );
    timer.unref?.();
  }

  private async hydrateAfterBootFailure(attempt: number): Promise<void> {
    const generation = this.featureSettingsGeneration;
    try {
      const settings = await this.getSingleton();
      if (generation !== this.featureSettingsGeneration) return;
      setRuntimeMarginMultiplier(settings.marginMultiplierGeneration);
      setRuntimeAgentChatMarginMultiplier(settings.marginMultiplierAgentChat);
      this.cacheFeatureSettings(parsePlatformFeatureSettings(settings));
    } catch (error) {
      this.logger?.warn('Margin multiplier boot retry failed', {
        attempt,
        error,
      });
      this.scheduleBootHydrationRetry(attempt + 1);
    }
  }

  /**
   * The margin lives in process memory, so a save on one API task never
   * reaches the others on its own. Each task re-reads the row when another
   * one announces a change.
   */
  private async subscribeToMarginUpdates(): Promise<void> {
    try {
      await this.redisService.subscribe(PLATFORM_MARGIN_UPDATED_CHANNEL, () => {
        void this.refreshRuntimeMargins();
      });
    } catch (error) {
      this.logger?.warn('Failed to subscribe to margin updates', { error });
    }
  }

  /** Keeps the last known margin when the read fails; never resets to defaults. */
  private async refreshRuntimeMargins(): Promise<void> {
    const generation = this.featureSettingsGeneration;
    try {
      const settings = await this.getSingleton();
      // A save in this process finished while the read was in flight, so the
      // row may be older than the margin it already applied.
      if (generation !== this.featureSettingsGeneration) return;
      setRuntimeMarginMultiplier(settings.marginMultiplierGeneration);
      setRuntimeAgentChatMarginMultiplier(settings.marginMultiplierAgentChat);
    } catch (error) {
      this.logger?.warn('Failed to refresh margin multipliers; keeping last', {
        error,
      });
    }
  }

  private async announceMarginUpdate(): Promise<void> {
    try {
      await this.redisService.publish(PLATFORM_MARGIN_UPDATED_CHANNEL, {
        updatedAt: new Date().toISOString(),
      });
    } catch (error) {
      this.logger?.warn('Failed to announce margin update', { error });
    }
  }

  /**
   * Return the singleton platform-settings row, creating it with defaults on
   * first access. Race-safe: a concurrent create loses the unique-key race and
   * re-reads the winner's row instead of surfacing a constraint error.
   */
  async getSingleton(): Promise<PlatformSetting> {
    const singletonWhere = {
      isDeleted: false,
      key: PLATFORM_SETTING_KEY,
    };
    const existing = await this.findOne(singletonWhere);
    if (existing) {
      return existing;
    }

    try {
      return await this.create({
        key: PLATFORM_SETTING_KEY,
      } as InternalCreatePlatformSettingPayload);
    } catch (error) {
      if (
        !(
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002'
        )
      ) {
        throw error;
      }

      const row = await this.findOne(singletonWhere);
      if (row) {
        return row;
      }
      throw new InternalServerErrorException(
        'Failed to initialize platform settings',
      );
    }
  }

  /**
   * The product feature switches (#5407), read through a short per-process
   * cache so hot paths (every agent tool result, every publish assessment)
   * cost one query per TTL rather than one per call.
   *
   * A write in this process replaces the cache at once; every other process
   * picks the change up within {@link PLATFORM_FEATURE_SETTINGS_CACHE_TTL_MS}
   * — no restart, no deploy. Workers sweeps call this on every tick, and the
   * TTL is shorter than any sweep interval.
   *
   * A failed read never fails the caller: it keeps the last value this
   * process read for one TTL, so a database blip neither flips a switch nor
   * becomes a query per call. Before any successful read it serves the
   * conservative unresolved profile, uncached.
   */
  async getFeatureSettings(): Promise<IPlatformFeatureSettings> {
    return (await this.getFeatureSettingsState()).settings;
  }

  /**
   * {@link getFeatureSettings} plus whether the values came from the
   * database. Before this process has ever read the row the state is
   * unresolved and carries {@link UNRESOLVED_PLATFORM_FEATURE_SETTINGS};
   * callers that must not guess (publish gates, the system-event outbox)
   * block or hold on it.
   */
  async getFeatureSettingsState(): Promise<IPlatformFeatureSettingsState> {
    const cached = this.featureSettingsCache;
    if (cached && Date.now() < cached.expiresAtMs) {
      return { isResolved: true, settings: cached.value };
    }

    this.pendingFeatureSettings ??= this.loadFeatureSettings().finally(() => {
      this.pendingFeatureSettings = undefined;
    });

    return this.pendingFeatureSettings;
  }

  private async loadFeatureSettings(): Promise<IPlatformFeatureSettingsState> {
    const generation = this.featureSettingsGeneration;
    let value: IPlatformFeatureSettings;
    try {
      value = parsePlatformFeatureSettings(await this.getSingleton());
    } catch (error: unknown) {
      const lastKnown = this.featureSettingsCache?.value;
      this.logger?.warn(
        'Failed to read platform feature settings; keeping the last known values',
        { error, hasLastKnownValues: Boolean(lastKnown) },
      );
      if (!lastKnown) {
        // Never cache a guess: the next call must retry the read rather than
        // serve the conservative profile for a whole TTL after recovery.
        return {
          isResolved: false,
          settings: UNRESOLVED_PLATFORM_FEATURE_SETTINGS,
        };
      }
      value = lastKnown;
    }

    if (generation !== this.featureSettingsGeneration) {
      const updated = this.featureSettingsCache?.value;
      if (updated) {
        // A write won the race. Neither this response nor the cache may
        // restore the older switches after the operator's successful save.
        return { isResolved: true, settings: updated };
      }
    } else {
      this.cacheFeatureSettings(value);
    }
    return { isResolved: true, settings: value };
  }

  private cacheFeatureSettings(value: IPlatformFeatureSettings): void {
    this.featureSettingsCache = {
      expiresAtMs: Date.now() + PLATFORM_FEATURE_SETTINGS_CACHE_TTL_MS,
      value,
    };
  }

  /**
   * Apply an operator update to the singleton row and re-hydrate both
   * process-scoped pricing runtimes so the new margins take effect
   * immediately in this process. Only whitelisted fields are patched — the
   * singleton `key` and `id` can never be mutated through this path.
   * `organizationId` is the one the operator is signed in to: the X account
   * that receives mentions is only accepted from there.
   */
  async updateSingleton(
    dto: UpdatePlatformSettingDto,
    organizationId: string,
  ): Promise<PlatformSetting> {
    this.assertTypedDecisionProviderAvailable(dto);
    this.assertModerationProviderAvailable(dto);

    const current = await this.getSingleton();
    await this.assertBrandVisionModelsSelectable(dto, current);
    const patchData: Prisma.PlatformSettingUpdateInput = {
      ...(dto.marginMultiplierGeneration === undefined
        ? {}
        : { marginMultiplierGeneration: dto.marginMultiplierGeneration }),
      ...(dto.marginMultiplierAgentChat === undefined
        ? {}
        : { marginMultiplierAgentChat: dto.marginMultiplierAgentChat }),
      ...(dto.marginInputMode === undefined
        ? {}
        : { marginInputMode: dto.marginInputMode }),
      ...(dto.typedDecisionProvider === undefined
        ? {}
        : { typedDecisionProvider: dto.typedDecisionProvider }),
      ...this.toFeaturePatch(dto),
      ...(await this.toXMentionAccountPatch(dto, current, organizationId)),
    };
    const hasFlagPatch = Object.keys(dto.flags ?? {}).length > 0;
    if (Object.keys(patchData).length === 0 && !hasFlagPatch) {
      setRuntimeMarginMultiplier(current.marginMultiplierGeneration);
      setRuntimeAgentChatMarginMultiplier(current.marginMultiplierAgentChat);
      return current;
    }

    if (dto.flags && hasFlagPatch) {
      await this.mergeFlags(current.id, dto.flags);
    }
    const updated =
      Object.keys(patchData).length > 0
        ? await this.patch(current.id, patchData)
        : await this.getSingleton();
    // Any read that started before the write finished may hold the old row.
    this.featureSettingsGeneration += 1;
    this.cacheFeatureSettings(parsePlatformFeatureSettings(updated));
    setRuntimeMarginMultiplier(updated.marginMultiplierGeneration);
    setRuntimeAgentChatMarginMultiplier(updated.marginMultiplierAgentChat);
    if (
      dto.marginMultiplierGeneration !== undefined ||
      dto.marginMultiplierAgentChat !== undefined
    )
      await this.announceMarginUpdate();
    return updated;
  }

  /**
   * Replace the pinned Featured workflow ids (#5511). `resolveNext` receives
   * the pins as stored right now (not the cached copy) and returns the new
   * ordered list, throwing to refuse the change. The write only lands if the
   * column still holds what was read, so two operators pinning at the same
   * moment cannot overwrite each other: the later one gets a conflict and
   * reloads. Returns the pins as stored after the write.
   */
  async updateFeaturedWorkflowIds(
    resolveNext: (current: readonly string[]) => Promise<readonly string[]>,
  ): Promise<readonly string[]> {
    const current = await this.getSingleton();
    const next = parseFeaturedWorkflowIds(
      await resolveNext(parseFeaturedWorkflowIds(current.featuredWorkflowIds)),
    );

    const { count } = await this.prisma.platformSetting.updateMany({
      data: { featuredWorkflowIds: next },
      where: {
        featuredWorkflowIds: { equals: current.featuredWorkflowIds },
        id: current.id,
        isDeleted: false,
      },
    });
    if (count === 0) {
      throw new ConflictException(
        'Featured workflows changed since they were loaded. Reload and try again.',
      );
    }

    const updated = await this.getSingleton();
    this.featureSettingsGeneration += 1;
    this.cacheFeatureSettings(parsePlatformFeatureSettings(updated));
    return parseFeaturedWorkflowIds(updated.featuredWorkflowIds);
  }

  /**
   * Merge a flag patch in one statement (#5468). Two operators switching
   * different flags at the same moment must both win; a read-modify-write of
   * the whole map would let the later save undo the earlier one.
   */
  private async mergeFlags(
    id: string,
    flags: Partial<Record<PlatformFlagKey, boolean>>,
  ): Promise<void> {
    // tenant-scope-ignore: platform-wide operator singleton, superadmin-only write
    await this.prisma.$executeRaw`
      UPDATE "platform_settings"
      SET "flags" = COALESCE("flags", '{}'::jsonb) || ${JSON.stringify(flags)}::jsonb,
          "updatedAt" = NOW()
      WHERE "id" = ${id}
        AND "isDeleted" = false
    `;
  }

  private toFeaturePatch(
    dto: UpdatePlatformSettingDto,
  ): Prisma.PlatformSettingUpdateInput {
    const patch: Prisma.PlatformSettingUpdateInput = {};
    for (const key of PATCHABLE_FEATURE_KEYS) {
      // `@IsOptional` lets `null` through; these columns are NOT NULL.
      if (dto[key] !== undefined && dto[key] !== null) {
        Object.assign(patch, { [key]: dto[key] });
      }
    }
    for (const key of NULLABLE_RUNTIME_KEYS) {
      if (dto[key] !== undefined)
        Object.assign(patch, { [key]: dto[key]?.trim() || null });
    }
    if (dto.mediaPerceptionVisionModel !== undefined) {
      patch.mediaPerceptionVisionModel =
        dto.mediaPerceptionVisionModel?.trim() || null;
    }
    if (dto.moderationThresholds) {
      patch.moderationThresholds = dto.moderationThresholds;
    }
    if (dto.systemEventsEnabledAt !== undefined) {
      patch.systemEventsEnabledAt =
        dto.systemEventsEnabledAt === null
          ? null
          : new Date(dto.systemEventsEnabledAt);
    }
    return patch;
  }

  /**
   * Refuse a brand vision model that is not a usable catalog row for its job.
   * Clearing a selection is always allowed, and a key left as it already is
   * never blocks an unrelated save (the model may have been disabled since).
   */
  private async assertBrandVisionModelsSelectable(
    dto: UpdatePlatformSettingDto,
    current: PlatformSetting,
  ): Promise<void> {
    const selections: Array<{
      kind: BrandVisionModelKind;
      next: string | null | undefined;
      stored: string | null;
    }> = [
      {
        kind: 'ocr',
        next: dto.brandVisionOcrModelKey,
        stored: current.brandVisionOcrModelKey ?? null,
      },
      {
        kind: 'detect',
        next: dto.brandVisionDetectModelKey,
        stored: current.brandVisionDetectModelKey ?? null,
      },
    ];
    for (const { kind, next, stored } of selections) {
      const key = next?.trim();
      if (!key || key === stored) continue;
      if (!(await this.brandVisionModels.resolve(kind, key))) {
        throw new BadRequestException(
          `${key} is not an active catalog model with a pinned version and per-second price tagged ${BRAND_VISION_CAPABILITY_BY_KIND[kind]}`,
        );
      }
    }
  }

  /**
   * The account that receives X mentions, stored with the organization it was
   * found in. The stored id is not checked again: the page resends it with
   * every save, also from another organization. `null` changes nothing, because
   * without an account the paid X subscription could no longer be removed; the
   * `x_mentions` flag is the off switch.
   */
  private async toXMentionAccountPatch(
    { xMentionCredentialId }: UpdatePlatformSettingDto,
    current: PlatformSetting,
    organizationId: string,
  ): Promise<Prisma.PlatformSettingUpdateInput> {
    if (
      !xMentionCredentialId ||
      xMentionCredentialId === current.xMentionCredentialId
    ) {
      return {};
    }
    if (
      !(await this.xMentionAccounts.isSelectable(
        organizationId,
        xMentionCredentialId,
      ))
    ) {
      throw new BadRequestException(
        'The account for X mentions must be an X account connected in your current organization',
      );
    }
    return { xMentionCredentialId, xMentionOrganizationId: organizationId };
  }

  /**
   * Refuse a moderation classifier this deployment has no credential for,
   * for the same reason as the typed-decision provider below.
   */
  private assertModerationProviderAvailable(
    dto: UpdatePlatformSettingDto,
  ): void {
    if (
      dto.moderationProvider !== 'openai' ||
      String(this.configService.get('OPENAI_API_KEY') ?? '').trim()
    ) {
      return;
    }

    throw new BadRequestException(
      'OpenAI moderation needs OPENAI_API_KEY to be configured on the server',
    );
  }

  /**
   * Refuse a provider this deployment has no credential for.
   *
   * Storing it would leave the operator looking at a setting that says Jev
   * while every decision quietly took the deterministic path — the failure
   * mode an admin switch exists to prevent.
   */
  private assertTypedDecisionProviderAvailable(
    dto: UpdatePlatformSettingDto,
  ): void {
    const provider = dto.typedDecisionProvider;
    if (
      provider === undefined ||
      isTypedDecisionProviderAvailable(provider, this.configService)
    ) {
      return;
    }

    throw new BadRequestException(
      `${TYPED_DECISION_PROVIDER_LABELS[provider]} needs TYPESAFE_API_KEY to be configured on the server`,
    );
  }
}
