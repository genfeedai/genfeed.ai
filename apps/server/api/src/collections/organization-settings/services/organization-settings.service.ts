import { CreateOrganizationSettingDto } from '@api/collections/organization-settings/dto/create-organization-setting.dto';
import { UpdateOrganizationSettingDto } from '@api/collections/organization-settings/dto/update-organization-setting.dto';
import type { OrganizationSettingDocument } from '@api/collections/organization-settings/schemas/organization-setting.schema';
import { DEFAULT_FREE_SEATS } from '@api/collections/organization-settings/utils/seat-policy.util';
import { OrganizationPaidAccessService } from '@api/common/subscriptions/organization-paid-access.service';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import { HEYGEN_IDENTITY_SERVICE } from '@api/services/integrations/heygen/heygen.tokens';
import {
  heyGenAvatarCandidateSchema,
  savedVoiceRefSchema,
} from '@api/services/integrations/heygen/heygen-identity.schema';
import type { HeyGenIdentityService } from '@api/services/integrations/heygen/services/heygen-identity.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import type {
  PopulateInput,
  PrismaFilter,
  PrismaUpdate,
} from '@api/shared/services/base/base-query-normalization.adapter';
import { hasOrganizationBilling, isCloudDeployment } from '@genfeedai/config';
import {
  ActivitySource,
  CreditTransactionCategory,
  ModelLifecycle,
} from '@genfeedai/contracts';
import type { PublishingQuotaTier } from '@genfeedai/contracts/constants';
import {
  LOWEST_COST_AGENT_CHAT_MODEL_KEY,
  LOWEST_COST_IMAGE_MODEL_KEY,
  LOWEST_COST_VIDEO_MODEL_KEY,
  MODEL_KEYS,
  parseOrganizationModuleOverrides,
  shouldUseLowestCostModelDefaults,
} from '@genfeedai/contracts/constants';
import type { IWebhookDeliveryStatus } from '@genfeedai/contracts/interfaces';
import {
  type IOnboardingJourneyMissionState,
  ONBOARDING_JOURNEY_MISSION_ORDER,
  ONBOARDING_JOURNEY_MISSIONS,
  type OnboardingJourneyMissionId,
} from '@genfeedai/contracts/types';
import {
  applyOrgModelToggle,
  isModelCallableForOrg,
  isModelInOrgBaseSet,
  type OrgModelOverrides,
  resolveOrgEnabledModels,
} from '@genfeedai/helpers';
import { Prisma, toPrismaJson } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { platformTenantProof } from '@libs/prisma/platform-scope';
import { getTenantContext } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Injectable } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

/**
 * The models a new organization keeps outside production. Avatar IV is the
 * cheaper avatar engine and renders every priced look type.
 */
const LOWEST_COST_MODEL_KEYS: readonly string[] = [
  LOWEST_COST_AGENT_CHAT_MODEL_KEY,
  LOWEST_COST_IMAGE_MODEL_KEY,
  LOWEST_COST_VIDEO_MODEL_KEY,
  MODEL_KEYS.REPLICATE_IDEOGRAM_AI_IDEOGRAM_4_5,
  MODEL_KEYS.HEYGEN_AVATAR_IV,
];

/** Ledger reference namespace of every Stripe checkout credit-pack grant. */
const CREDIT_PACK_REFERENCE_PREFIX = 'stripe-checkout-session:';

@Traced()
@Injectable()
export class OrganizationSettingsService extends BaseService<
  OrganizationSettingDocument,
  CreateOrganizationSettingDto,
  UpdateOrganizationSettingDto
> {
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
    private readonly moduleRef: ModuleRef,
    private readonly configService: ConfigService,
  ) {
    super(prisma, 'organizationSetting', logger);
  }

  /** Same server runtime for settings HTTP and bootstrap; never persisted or writable. */
  protected override normalizeDocument(
    document: unknown,
  ): OrganizationSettingDocument {
    return {
      ...super.normalizeDocument(document),
      hasOrganizationBilling: hasOrganizationBilling(),
      hasPaidModuleSubscription: null,
      hasPurchasedCredits: null,
      publishingQuotaTier: null,
    };
  }

  /**
   * `hasPaidModuleSubscription` and `hasPurchasedCredits` are presentation
   * hints for settings clients. Resolving them costs subscription,
   * billing-account and revenue reads, so only the callers that serialize
   * settings to a client ask for them with `includePaidHint`; server-side
   * callers get `null`.
   */
  override async findOne(
    params: PrismaFilter,
    populate: PopulateInput = [],
    options: { includePaidHint?: boolean } = {},
  ): Promise<OrganizationSettingDocument | null> {
    const found = await super.findOne(params, populate);
    if (!found) return null;
    // Clients read the computed list; server callers resolve it themselves.
    const settings = options.includePaidHint
      ? await this.withEnabledModelIds(found)
      : found;
    if (!settings.hasOrganizationBilling)
      return { ...settings, hasPaidModuleSubscription: true };
    if (!options.includePaidHint) return settings;
    // Internal credential/onboarding reads can retain their caller-owned settings
    // while a selected superadmin GET has another active tenant. A runtime
    // entitlement hint must remain unavailable rather than query that other scope.
    const tenant = getTenantContext();
    if (tenant && tenant.organizationId !== settings.organizationId)
      return settings;
    if (!settings.organizationId) return settings;

    const [
      hasPaidModuleSubscription,
      hasPurchasedCredits,
      publishingQuotaTier,
    ] = await Promise.all([
      this.resolvePaidModuleSubscription(settings.organizationId),
      this.resolveHasPurchasedCredits(settings.organizationId),
      this.resolvePublishingQuotaTier(settings.organizationId),
    ]);
    return {
      ...settings,
      hasPaidModuleSubscription,
      hasPurchasedCredits,
      publishingQuotaTier,
    };
  }

  /** The daily publishing cap tier the settings page shows its sliders for. */
  private async resolvePublishingQuotaTier(
    organizationId: string,
  ): Promise<PublishingQuotaTier | null> {
    try {
      // Loaded on first use: the tier service reaches the credits and
      // subscription services, which reach this one, and a static import would
      // leave `OrganizationSettingsService` undefined where the cycle starts.
      const { PublishingQuotaTierService } = await import(
        '@api/collections/organization-settings/services/publishing-quota-tier.service'
      );
      const tiers = this.moduleRef.get(PublishingQuotaTierService, {
        strict: false,
      });
      return tiers ? await tiers.resolve(organizationId) : null;
    } catch {
      this.logger?.warn?.('Publishing quota tier unavailable', {
        organizationId,
      });
      return null;
    }
  }

  private async resolvePaidModuleSubscription(
    organizationId: string,
  ): Promise<boolean | null> {
    try {
      const paidAccess = this.moduleRef.get(OrganizationPaidAccessService, {
        strict: false,
      });
      if (!paidAccess) return null;
      const isGated = await paidAccess.isSubscriptionGatedFresh(organizationId);
      return typeof isGated === 'boolean' ? !isGated : null;
    } catch {
      this.logger?.warn?.(
        'Organization module subscription eligibility unavailable',
        { organizationId },
      );
      return null;
    }
  }

  /**
   * True once the organization has bought a credit pack. Credit buyers get
   * every quality tier (#8482). Reads the credit ledger, which holds every
   * pack grant since credits launched: a checkout grant carries a
   * `stripe-checkout-session:*` reference, and older PAYG packs carry the
   * PAYG source. Subscription grants (`stripe-invoice:*`, `RESET`) do not
   * count.
   */
  private async resolveHasPurchasedCredits(
    organizationId: string,
  ): Promise<boolean | null> {
    try {
      const purchase = await this.prisma.creditTransaction.findFirst({
        select: { id: true },
        where: {
          amount: { gt: 0 },
          category: CreditTransactionCategory.ADD,
          isDeleted: false,
          organizationId,
          OR: [
            { referenceType: { startsWith: CREDIT_PACK_REFERENCE_PREFIX } },
            { source: ActivitySource.PAY_AS_YOU_GO },
          ],
        },
      });
      return purchase !== null;
    } catch {
      this.logger?.warn?.('Organization credit purchase history unavailable', {
        organizationId,
      });
      return null;
    }
  }

  async patch(
    id: string,
    updateDto: Partial<UpdateOrganizationSettingDto> | PrismaUpdate,
    populate: PopulateInput = [],
  ): Promise<OrganizationSettingDocument> {
    const data: PrismaUpdate = { ...updateDto };
    this.validateModuleOverrides(data);
    if (data.defaultAvatarRef || data.defaultVoiceRef) {
      const organizationId = getTenantContext()?.organizationId;
      const existing = await this.findOneSelect(
        { id, ...(organizationId ? { organizationId } : {}) },
        { organizationId: true },
      );
      if (!existing) throw new NotFoundException('Organization settings', id);
      const identities = this.moduleRef.get<HeyGenIdentityService>(
        HEYGEN_IDENTITY_SERVICE,
        {
          strict: false,
        },
      );
      if (data.defaultAvatarRef) {
        const candidate = data.defaultAvatarRef;
        const parsed = heyGenAvatarCandidateSchema.safeParse(candidate);
        if (!parsed.success)
          throw new BadRequestException('Invalid avatar reference');
        data.defaultAvatarRef = await identities.avatarDefault(
          parsed.data,
          existing.organizationId,
        );
        data.defaultAvatarPhotoUrl = null;
        data.defaultAvatarIngredientId = null;
      }
      if (data.defaultVoiceRef) {
        const voice = data.defaultVoiceRef;
        const parsed = savedVoiceRefSchema.safeParse(voice);
        if (!parsed.success)
          throw new BadRequestException('Invalid voice reference');
        data.defaultVoiceRef = await identities.voiceDefault(
          parsed.data,
          existing.organizationId,
        );
      }
    } else if (data.defaultAvatarPhotoUrl || data.defaultAvatarIngredientId)
      data.defaultAvatarRef = null;
    return super.patch(id, data, populate);
  }

  private validateModuleOverrides(data: PrismaUpdate): void {
    if (!Object.hasOwn(data, 'moduleOverrides')) return;
    const overrides = parseOrganizationModuleOverrides(data.moduleOverrides);
    if (!overrides)
      throw new BadRequestException('Invalid organization module preferences');
    data.moduleOverrides = overrides;
  }

  /**
   * Outside production a new organization starts on the lowest-cost models
   * only: every other catalog model is recorded as turned off. In production
   * it starts with no overrides, so it has the whole catalog.
   */
  private async resolveCreationModelOverrides(): Promise<{
    disabledModelKeys?: string[];
  }> {
    if (
      !shouldUseLowestCostModelDefaults({
        isCloud: isCloudDeployment(),
        nodeEnv: this.configService.get('NODE_ENV'),
      })
    ) {
      return {};
    }
    const lowestCostKeys: ReadonlySet<string> = new Set(LOWEST_COST_MODEL_KEYS);
    const platformModels = await this.loadModelCandidates(null);
    return {
      disabledModelKeys: platformModels
        .filter(
          (model) =>
            isModelInOrgBaseSet(model, '') && !lowestCostKeys.has(model.key),
        )
        .map((model) => model.key)
        .sort(),
    };
  }

  /**
   * The rows the availability rule runs over: live, non-variant, non-retired
   * platform models plus the organization's own (`null` = platform only).
   */
  private async loadModelCandidates(organizationId: string | null) {
    // sql-risk-audit: ignore unbounded-read -- The model catalog (hundreds of rows) plus one organization's own models, seven narrow columns.
    // tenant-scope-ignore: platform catalog rows plus this organization's own rows, with isDeleted:false; other tenants never match
    return this.prisma.model.findMany({
      orderBy: { key: 'asc' },
      select: {
        id: true,
        isActive: true,
        isProviderVariant: true,
        isPublic: true,
        key: true,
        lifecycle: true,
        organizationId: true,
      },
      where: {
        isActive: true,
        isDeleted: false,
        isProviderVariant: false,
        lifecycle: { not: ModelLifecycle.RETIRED },
        // Platform-only reads (organization creation) carry the active
        // tenant as guard proof; the organizationId filter picks the rows.
        ...(organizationId
          ? { OR: [{ organizationId: null }, { organizationId }] }
          : { AND: platformTenantProof(), organizationId: null }),
      },
    });
  }

  private async readModelOverrides(
    organizationId: string,
  ): Promise<OrgModelOverrides | null> {
    return this.prisma.organizationSetting.findFirst({
      select: { disabledModelKeys: true, enabledModelKeys: true },
      where: { organizationId },
    });
  }

  /**
   * Ids of the models the organization can use: catalog models and its own,
   * minus the ones it turned off, plus the ones outside the catalog it turned
   * on. Nothing is stored per organization except those two lists, so a new or
   * retired model needs no write to any organization.
   */
  async resolveEnabledModelIds(
    organizationId: string,
    overrides?: OrgModelOverrides | null,
  ): Promise<string[]> {
    const [candidates, stored] = await Promise.all([
      this.loadModelCandidates(organizationId),
      overrides === undefined
        ? this.readModelOverrides(organizationId)
        : Promise.resolve(overrides),
    ]);
    return resolveOrgEnabledModels(candidates, organizationId, stored).map(
      (model) => model.id,
    );
  }

  /**
   * The model side of a settings save: the overrides `changes` produce (null
   * when there are none, so the stored lists stay as they are) and the
   * enabled model ids that result.
   */
  async prepareModelSave(
    setting: OrganizationSettingDocument,
    changes: ReadonlyArray<{ modelKey: string; isEnabled: boolean }> = [],
  ): Promise<{
    enabledModelIds: string[];
    overrides: {
      disabledModelKeys: string[];
      enabledModelKeys: string[];
    } | null;
  }> {
    if (changes.length === 0) {
      return {
        enabledModelIds: await this.resolveEnabledModelIds(
          setting.organizationId,
          setting,
        ),
        overrides: null,
      };
    }
    const { enabledModelIds, ...overrides } = await this.applyModelChanges(
      setting,
      changes,
    );
    return { enabledModelIds, overrides };
  }

  /**
   * Saves a settings patch together with the model overrides from
   * {@link prepareModelSave}. The overrides are not client-writable fields of
   * the settings DTO, so they are written here, right after the patch.
   */
  async patchWithModelOverrides(
    id: string,
    settings: UpdateOrganizationSettingDto,
    overrides: {
      disabledModelKeys: string[];
      enabledModelKeys: string[];
    } | null,
  ): Promise<OrganizationSettingDocument> {
    const patched = await this.patch(id, settings);
    if (!overrides) return patched;
    await this.prisma.organizationSetting.update({
      data: {
        disabledModelKeys: overrides.disabledModelKeys,
        enabledModelKeys: overrides.enabledModelKeys,
      },
      where: { id, organizationId: patched.organizationId },
    });
    return { ...patched, ...overrides };
  }

  private async withEnabledModelIds(
    settings: OrganizationSettingDocument,
  ): Promise<OrganizationSettingDocument> {
    if (!settings.organizationId) return settings;
    return {
      ...settings,
      enabledModelIds: await this.resolveEnabledModelIds(
        settings.organizationId,
        {
          disabledModelKeys: settings.disabledModelKeys ?? [],
          enabledModelKeys: settings.enabledModelKeys ?? [],
        },
      ),
    };
  }

  /**
   * Applies model on/off changes to the stored overrides and returns the new
   * lists with the resulting enabled model ids. A key must name a model the
   * organization could use: a retired, inactive, variant or other
   * organization's model is refused. At least one model must stay enabled.
   */
  async applyModelChanges(
    setting: Pick<
      OrganizationSettingDocument,
      'disabledModelKeys' | 'enabledModelKeys' | 'organizationId'
    >,
    changes: ReadonlyArray<{ modelKey: string; isEnabled: boolean }>,
  ): Promise<{
    disabledModelKeys: string[];
    enabledModelIds: string[];
    enabledModelKeys: string[];
  }> {
    const organizationId = setting.organizationId;
    const candidates = await this.loadModelCandidates(organizationId);
    const byKey = new Map(candidates.map((model) => [model.key, model]));
    let overrides = {
      disabledModelKeys: [...(setting.disabledModelKeys ?? [])],
      enabledModelKeys: [...(setting.enabledModelKeys ?? [])],
    };
    for (const change of changes) {
      const model = byKey.get(change.modelKey.trim());
      if (!model || !isModelCallableForOrg(model, organizationId)) {
        throw new BadRequestException(
          `Model "${change.modelKey}" is not available to this organization`,
        );
      }
      overrides = applyOrgModelToggle(
        model,
        organizationId,
        change.isEnabled,
        overrides,
      );
    }
    const enabledModelIds = resolveOrgEnabledModels(
      candidates,
      organizationId,
      overrides,
    ).map((model) => model.id);
    if (enabledModelIds.length === 0) {
      throw new BadRequestException(
        'At least one model must remain enabled for the organization',
      );
    }
    return { ...overrides, enabledModelIds };
  }

  /**
   * Org-bootstrap chokepoint: all organization-creation paths funnel through
   * settings creation. System workflows are **not** cloned here (#2176) —
   * tenants discover them via `GET /workflows?source=system-catalog` and
   * install via `POST /workflows` with `sourceType: "system-catalog"`.
   */
  async create(
    createDto: CreateOrganizationSettingDto,
    populate?: Parameters<
      BaseService<
        OrganizationSettingDocument,
        CreateOrganizationSettingDto,
        UpdateOrganizationSettingDto
      >['create']
    >[1],
  ): Promise<OrganizationSettingDocument> {
    const data: PrismaUpdate = { ...createDto };
    this.validateModuleOverrides(data);
    if (createDto.defaultAvatarRef || createDto.defaultVoiceRef) {
      const identities = this.moduleRef.get<HeyGenIdentityService>(
        HEYGEN_IDENTITY_SERVICE,
        {
          strict: false,
        },
      );
      if (createDto.defaultAvatarRef) {
        data.defaultAvatarRef = await identities.avatarDefault(
          createDto.defaultAvatarRef,
          createDto.organizationId,
        );
        data.defaultAvatarPhotoUrl = null;
        data.defaultAvatarIngredientId = null;
      }
      if (createDto.defaultVoiceRef)
        data.defaultVoiceRef = await identities.voiceDefault(
          createDto.defaultVoiceRef,
          createDto.organizationId,
        );
    }
    return super.create(
      data as unknown as CreateOrganizationSettingDto,
      populate ?? [],
    );
  }

  /**
   * Settings reads must not 404 when the row is missing. Demo/cloud orgs
   * created before settings were required, or rows lost in a migration, still
   * have to toggle models.
   */
  async ensureForOrganization(
    organizationId: string,
    options: { includePaidHint?: boolean } = {},
  ): Promise<OrganizationSettingDocument> {
    const activeOrganization = await this.prisma.organization.findFirst({
      select: { id: true },
      where: { id: organizationId, isDeleted: false },
    });
    if (!activeOrganization) {
      throw new NotFoundException('Organization', organizationId);
    }

    const existing = await this.findOne({ organizationId }, [], options);
    if (existing) {
      return existing;
    }

    const modelOverrides = await this.resolveCreationModelOverrides();

    try {
      const created = await this.create({
        brandsLimit: 0,
        isAutoEvaluateEnabled: false,
        isBrandVisionChecksEnabled: false,
        isBreakoutAutoPublishEnabled: false,
        isBreakoutRepurposeDraftsEnabled: false,
        isBreakoutResponsesEnabled: false,
        isGenerateArticlesEnabled: false,
        isGenerateImagesEnabled: true,
        isGenerateMusicEnabled: true,
        isGenerateVideosEnabled: true,
        isLinkTrackingEnabled: true,
        isMcpApprovalRequired: false,
        isMarketplaceMemberPurchaseEnabled: false,
        isNotificationsDiscordEnabled: false,
        isNotificationsTelegramEnabled: false,
        isNotificationsEmailEnabled: true,
        isVerifyIngredientEnabled: true,
        isVerifyScriptEnabled: true,
        isVerifyVideoEnabled: true,
        isVoiceControlEnabled: false,
        isWatermarkEnabled: true,
        isWebhookEnabled: false,
        isWhitelabelEnabled: false,
        // Cloud launches app by app: a new organization starts without
        // Storyboard and an operator opens it per organization.
        ...(isCloudDeployment()
          ? { moduleOverrides: { storyboard: false } }
          : {}),
        organizationId,
        seatsLimit: DEFAULT_FREE_SEATS,
        timezone: 'UTC',
      });
      if (!modelOverrides.disabledModelKeys?.length) {
        return options.includePaidHint
          ? this.withEnabledModelIds(created)
          : created;
      }
      await this.prisma.organizationSetting.update({
        data: modelOverrides,
        where: { id: created.id, organizationId },
      });
      const withOverrides = { ...created, ...modelOverrides };
      return options.includePaidHint
        ? this.withEnabledModelIds(withOverrides)
        : withOverrides;
    } catch (error: unknown) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
        throw error;
      }

      if (error.code === 'P2003') {
        throw new NotFoundException('Organization', organizationId);
      }

      if (error.code !== 'P2002') {
        throw error;
      }

      const raced = await this.findOne({ organizationId }, [], options);
      if (!raced) {
        throw error;
      }
      return raced;
    }
  }

  private readJourneyState(
    missions: unknown,
  ): IOnboardingJourneyMissionState[] | undefined {
    return Array.isArray(missions)
      ? (missions as unknown as IOnboardingJourneyMissionState[])
      : undefined;
  }

  async recordWebhookDeliveryStatus(
    organizationId: string,
    status: IWebhookDeliveryStatus,
  ): Promise<void> {
    const setting = await this.prisma.organizationSetting.findFirst({
      select: { id: true },
      where: { organizationId },
    });

    if (!setting) {
      return;
    }

    await this.prisma.organizationSetting.update({
      data: { webhookDeliveryStatus: toPrismaJson(status) },
      where: { id: setting.id, organizationId },
    });
  }

  async ensureJourneyState(
    organizationId: string,
  ): Promise<IOnboardingJourneyMissionState[]> {
    const settings = await this.findOneSelect(
      { organizationId: organizationId },
      { id: true, onboardingJourneyMissions: true },
    );

    if (!settings) {
      return [];
    }

    const storedMissions = this.readJourneyState(
      settings.onboardingJourneyMissions,
    );
    const nextState = this.normalizeJourneyState(storedMissions);

    const shouldPersist =
      (storedMissions?.length ?? 0) !== nextState.length ||
      nextState.some((mission, index) => {
        const current = storedMissions?.[index];
        return (
          !current ||
          current.id !== mission.id ||
          current.rewardCredits !== mission.rewardCredits
        );
      });

    if (shouldPersist) {
      await this.patch(String(settings.id), {
        onboardingJourneyMissions: nextState,
      });
    }

    return nextState;
  }

  normalizeJourneyState(
    missions?: IOnboardingJourneyMissionState[],
  ): IOnboardingJourneyMissionState[] {
    const missionMap = new Map(
      (missions ?? []).map((mission) => [mission.id, mission]),
    );

    return ONBOARDING_JOURNEY_MISSIONS.map((mission) => {
      const current = missionMap.get(mission.id);
      return {
        completedAt: current?.completedAt ?? null,
        id: mission.id,
        isCompleted: current?.isCompleted ?? false,
        rewardClaimed: current?.rewardClaimed ?? false,
        rewardCredits: mission.rewardCredits,
      };
    });
  }

  getNextRecommendedJourneyMission(
    missions?: IOnboardingJourneyMissionState[],
  ): OnboardingJourneyMissionId | null {
    const normalized = this.normalizeJourneyState(missions);
    return (
      ONBOARDING_JOURNEY_MISSION_ORDER.find((missionId) => {
        const mission = normalized.find((item) => item.id === missionId);
        return !mission?.isCompleted;
      }) ?? null
    );
  }
}
