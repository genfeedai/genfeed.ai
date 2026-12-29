import { CreateModelDto } from '@api/collections/models/dto/create-model.dto';
import { UpdateModelDto } from '@api/collections/models/dto/update-model.dto';
import type { ModelDocument } from '@api/collections/models/schemas/model.schema';
import {
  crunModelCatalogPatch,
  validateProviderApprovalAndResolveCrunContract,
} from '@api/collections/models/services/crun-model-contract.util';
import {
  PRICING_ATTENTION_SELECT,
  PUBLIC_MODEL_CATALOG_SELECT,
  type PublicModelCatalogDocument,
  type PublicModelCatalogFilters,
} from '@api/collections/models/services/public-model-catalog.types';
import {
  findModelBillablePricingProfile,
  parseContractReviewedPricing,
} from '@api/collections/models/utils/model-billable-pricing-profile.util';
import { isTrainedModelVersion } from '@api/collections/models/utils/model-key.util';
import { mergeOperatorOverriddenFields } from '@api/collections/models/utils/model-operator-overrides.util';
import { withoutUnpriceableModels } from '@api/collections/models/utils/model-pricing-attention.util';
import {
  findModelProviderOfferQuote,
  type RoutedPricingProfile,
} from '@api/collections/models/utils/model-provider-offer-quote.util';
import { findPublicModelDetailBySlug } from '@api/collections/models/utils/model-public-detail.util';
import {
  getModelProviderConfig,
  projectRegistryModelDocument,
} from '@api/collections/models/utils/model-reviewed-pricing.util';
import { isOpenRouterTokenRateContract } from '@api/collections/models/utils/openrouter-token-rate.util';
import { findPublicModelCreditRates } from '@api/collections/models/utils/public-credit-rates.util';
import { toPublicModelCatalogDocument } from '@api/collections/models/utils/public-model-catalog-document.util';
import {
  buildTrainedModelCreateInput,
  type RegistryCreateInput,
} from '@api/collections/models/utils/trained-model-registration.util';
import type { TrainingDocument } from '@api/collections/trainings/schemas/training.schema';
import { ValidationException } from '@api/exceptions/validation.exception';
import type { ModelCreditQuoteInput } from '@api/helpers/utils/credits/model-credit-quote.util';
import { ByokService } from '@api/services/byok/byok.service';
import { inlineOpenapiInputSchema } from '@api/services/integrations/provider-schema/openapi-property.util';
import {
  deriveUnsetCapabilityColumns,
  pricedResolutionValues,
} from '@api/services/integrations/provider-schema/provider-model-capabilities.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { BaseService } from '@api/shared/services/base/base.service';
import type { AggregatePaginateResult } from '@api/types/aggregate-paginate-result';
import {
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
} from '@genfeedai/contracts';
import type {
  IModelProviderContractSnapshot,
  IModelProviderContracts,
  ModelReviewStatus,
  PublicModelDetail,
} from '@genfeedai/contracts/interfaces';
import { type Prisma, toPrismaJson } from '@genfeedai/prisma';
import { isRecord } from '@genfeedai/utils/data/extract.util';
import type { AggregationOptions } from '@libs/interfaces/query.interface';
import { LoggerService } from '@libs/logger/logger.service';
import {
  platformOrTenantScope,
  withPlatformTenantArm,
} from '@libs/prisma/platform-scope';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';

const NON_ALPHANUMERIC_RUNS_PATTERN = /[^a-z0-9]+/g;
const REPEATED_HYPHENS_PATTERN = /-{2,}/g;
const EDGE_HYPHEN_PATTERN = /^-|-$/g;

const PAGINATION_OPTION_KEYS = new Set([
  'allowDiskUse',
  'countQuery',
  'customLabels',
  'limit',
  'offset',
  'page',
  'pagination',
  'sort',
  'useFacet',
]);

type FindAvailableModelsParams = {
  category?: string;
  enabledModelIds?: string[];
  isActive?: boolean;
  organizationId?: string;
};

type RegistryReviewPatch = Omit<Partial<UpdateModelDto>, 'providerCostUsd'> & {
  // Off the public create/update contract: `createModel` derives it from the
  // lifecycle, `transitionLifecycle` owns it, review approval clears it here.
  isLegacy?: boolean;
  lastSyncedAt?: Date;
  rejectionReason?: string;
  reviewedAt?: Date;
  reviewedBy?: string;
  reviewStatus?: ModelReviewStatus;
  reviewedProviderContractVersion?: string;
  pendingProviderContractVersion?: null;
  providerInputSchema?: Prisma.InputJsonValue;
  providerSchemaFamily?: string;
  providerPricingSyncedAt?: Date;
  providerSyncStatus?: string;
  pricingType?: string;
  providerCostUsd?: number | null;
  aspectRatios?: string[];
  defaultAspectRatio?: string;
  maxOutputs?: number;
  isBatchSupported?: boolean;
  hasResolutionOptions?: boolean;
};

const MODEL_REGISTRY_INCLUDE = {
  providerContracts: PRICING_ATTENTION_SELECT.providerContracts,
  providerOffers: { select: { executionModel: { select: { key: true } } } },
} satisfies Prisma.ModelInclude;

@Traced()
@Injectable()
export class ModelsService extends BaseService<
  ModelDocument,
  CreateModelDto,
  UpdateModelDto
> {
  constructor(
    public readonly prisma: PrismaService,
    public readonly logger: LoggerService,
    @Inject(ByokService) private readonly byok?: ByokService,
  ) {
    super(prisma, 'model', logger);
  }

  private isModelRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
  }

  private readString(value: unknown): string | undefined {
    return typeof value === 'string' && value.trim().length > 0
      ? value.trim()
      : undefined;
  }

  private readStringArray(value: unknown): string[] {
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string')
      : [];
  }

  private readModelCategory(value: unknown): ModelCategory | undefined {
    const category = this.readString(value);
    return category &&
      Object.values(ModelCategory).includes(category as ModelCategory)
      ? (category as ModelCategory)
      : undefined;
  }

  private slugify(value: string): string {
    return value
      .toLowerCase()
      .replace(NON_ALPHANUMERIC_RUNS_PATTERN, '-')
      .replace(REPEATED_HYPHENS_PATTERN, '-')
      .replace(EDGE_HYPHEN_PATTERN, '');
  }

  private async resolveOrganizationSlug(
    organizationId: string,
  ): Promise<string> {
    const organization = await this.prisma.organization.findUnique({
      select: { label: true, slug: true },
      where: { id: organizationId },
    });

    return (
      this.readString(organization?.slug) ??
      this.slugify(this.readString(organization?.label) ?? organizationId) ??
      organizationId
    );
  }

  private getTrainingId(training: TrainingDocument): string {
    const trainingId = this.readString(training.id);
    if (!trainingId) {
      throw new Error('Training id is required to create a model');
    }

    return trainingId;
  }

  private getTrainingConfig(
    training: TrainingDocument,
  ): Record<string, unknown> {
    return this.isModelRecord(training.config) ? training.config : {};
  }

  private getTrainingModelKey(training: TrainingDocument): string | undefined {
    const config = this.getTrainingConfig(training);
    return (
      this.readString(config.baseModel) ??
      this.readString(training.baseModel) ??
      this.readString(config.model) ??
      this.readString(training.model)
    );
  }

  private splitModelData(
    data: Record<string, unknown>,
    existingConfig?: Record<string, unknown>,
  ): Record<string, unknown> {
    const nextData = Object.fromEntries(
      Object.entries(data).filter(
        ([key, value]) => key !== 'providerConfig' && value !== undefined,
      ),
    );
    const providerConfig = data.providerConfig;
    if (this.isModelRecord(providerConfig)) {
      nextData.config = providerConfig;
    } else if (existingConfig !== undefined) {
      nextData.config = existingConfig;
    }
    return nextData;
  }

  private normalizeWhereForModel(
    where: Record<string, unknown>,
  ): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(where).map(([key, value]) => {
        if (
          (key === 'AND' || key === 'OR' || key === 'NOT') &&
          Array.isArray(value)
        ) {
          return [
            key,
            value
              .filter((entry) => this.isModelRecord(entry))
              .map((entry) => this.normalizeWhereForModel(entry)),
          ];
        }

        return [key, value];
      }),
    );
  }

  private extractModelOptionsWhere(
    options: AggregationOptions,
  ): Record<string, unknown> {
    return Object.fromEntries(
      Object.entries(options).filter(
        ([key, value]) =>
          !PAGINATION_OPTION_KEYS.has(key) && value !== undefined,
      ),
    );
  }

  private getFindAllWhere(
    input: unknown,
    options: AggregationOptions,
  ): Record<string, unknown> {
    const inputWhere =
      this.isModelRecord(input) && this.isModelRecord(input.where)
        ? input.where
        : this.isModelRecord(input)
          ? input
          : {};

    return {
      ...inputWhere,
      ...this.extractModelOptionsWhere(options),
    };
  }

  private getFindAllOrderBy(
    input: unknown,
    options: AggregationOptions,
  ): Prisma.ModelOrderByWithRelationInput[] {
    if (this.isModelRecord(input) && this.isModelRecord(input.orderBy)) {
      return Object.entries(input.orderBy).map(([key, value]) => ({
        [key]: value === 1 ? 'asc' : 'desc',
      }));
    }

    if (this.isModelRecord(options.sort)) {
      return Object.entries(options.sort).map(([key, value]) => ({
        [key]: value === 1 ? 'asc' : 'desc',
      }));
    }

    return [{ createdAt: 'desc' }];
  }

  /**
   * Public catalog projection: only the public contract plus the private
   * pricing inputs needed for live credits, so a new internal registry column
   * cannot leak into the anonymous catalog. Unpriceable (red) models are left out.
   */
  async findPublicCatalog(
    filters: PublicModelCatalogFilters,
    options: AggregationOptions,
  ): Promise<AggregatePaginateResult<PublicModelCatalogDocument>> {
    const page = options.page ?? 1;
    const limit = options.limit ?? 50;
    const where = await withoutUnpriceableModels(this.prisma, {
      ...(filters.category ? { category: filters.category } : {}),
      isActive: true,
      isDeleted: false,
      isLegacy: false,
      isPublic: true,
      isProviderVariant: false,
      organizationId: null,
      ...(filters.provider ? { provider: filters.provider } : {}),
    });
    const [rows, totalDocs] = await Promise.all([
      // tenant-scope-ignore: the anonymous catalog is restricted to active global rows with organizationId:null and isDeleted:false in the shared where above
      this.prisma.model.findMany({
        orderBy: [
          { isHighlighted: 'desc' },
          { isDefault: 'desc' },
          { label: 'asc' },
        ],
        select: PUBLIC_MODEL_CATALOG_SELECT,
        skip: (page - 1) * limit,
        take: limit,
        where,
      }),
      // tenant-scope-ignore: the anonymous catalog count reuses the same global-only organizationId:null and isDeleted:false filter as the projected rows
      this.prisma.model.count({ where }),
    ]);
    const creditRates = await findPublicModelCreditRates(
      this.prisma,
      rows.map((row) => row.id),
    );
    const totalPages = Math.ceil(totalDocs / limit);

    return {
      docs: rows.map((row) =>
        toPublicModelCatalogDocument(row, creditRates.get(row.id) ?? []),
      ),
      hasNextPage: page * limit < totalDocs,
      hasPrevPage: page > 1,
      limit,
      nextPage: page * limit < totalDocs ? page + 1 : null,
      page,
      pagingCounter: (page - 1) * limit + 1,
      prevPage: page > 1 ? page - 1 : null,
      totalDocs,
      totalPages,
    };
  }

  /**
   * Public detail view for one platform model identified by its URL slug
   * (`alibaba-happywan`) or canonical key (`alibaba/happywan`). Exposes only
   * public-safe catalog metadata, reviewed provider list/promo pricing, and
   * historical price observations.
   */
  async findPublicDetailBySlug(
    slugOrKey: string,
  ): Promise<PublicModelDetail | null> {
    return await findPublicModelDetailBySlug(this.prisma, slugOrKey);
  }

  // Registry reads are global-plus-org (organizationId:null is the platform catalog),
  // so scopedWhere would hide it: default isDeleted:false, narrow org to org-or-global.
  private withRegistryVisibility(
    params: Record<string, unknown>,
  ): Record<string, unknown> {
    const scopedParams: Record<string, unknown> = {
      isDeleted: false,
      ...params,
    };
    const organizationId = scopedParams.organizationId;
    if (organizationId === undefined || organizationId === null) {
      // Platform rows only named, or no organization named at all: inside a
      // request the CLOUD tenant guard needs the caller's organization, so the
      // read widens to platform rows plus the caller's own (never another's).
      return withPlatformTenantArm(scopedParams);
    }
    delete scopedParams.organizationId;
    const existingOr = Array.isArray(scopedParams.OR)
      ? (scopedParams.OR as Array<Record<string, unknown>>)
      : undefined;
    const orgVisibilityOr: Array<Record<string, unknown>> = [
      { organizationId },
      { organizationId: null },
    ];
    if (existingOr) {
      scopedParams.AND = [{ OR: existingOr }, { OR: orgVisibilityOr }];
      delete scopedParams.OR;
    } else {
      scopedParams.OR = orgVisibilityOr;
    }
    return scopedParams;
  }

  /** Exact internal lookup for billing; no version stripping or display samples. */
  async findBillablePricingProfile(
    key: string,
    organizationId?: string,
    input?: ModelCreditQuoteInput,
  ): Promise<RoutedPricingProfile | null> {
    if (input) {
      const routed = await findModelProviderOfferQuote(
        this.prisma,
        key,
        organizationId,
        input,
        this.byok,
      );
      if (routed) return routed;
    }
    return findModelBillablePricingProfile(this.prisma, key, organizationId);
  }

  override async findOne(
    params: Record<string, unknown>,
  ): Promise<ModelDocument | null> {
    // tenant-scope-ignore: withRegistryVisibility always sets isDeleted and restricts a supplied organizationId to org-or-global rows; the registry is intentionally global-plus-org
    const model = await this.prisma.model.findFirst({
      include: MODEL_REGISTRY_INCLUDE,
      where: this.normalizeWhereForModel(
        this.withRegistryVisibility(params),
      ) as Prisma.ModelWhereInput,
    });
    return model ? projectRegistryModelDocument(model) : null;
  }

  override async find(
    params: Record<string, unknown>,
    populate: Parameters<BaseService<ModelDocument>['find']>[1] = [],
  ): Promise<ModelDocument[]> {
    void populate;
    // tenant-scope-ignore: registry reads are platform plus the active tenant: withPlatformTenantArm adds the tenant arm, and isDeleted is part of the caller where
    const models = await this.prisma.model.findMany({
      include: MODEL_REGISTRY_INCLUDE,
      where: this.normalizeWhereForModel(
        withPlatformTenantArm(params),
      ) as Prisma.ModelWhereInput,
    });
    return models.map((model) => projectRegistryModelDocument(model));
  }

  override async create(
    createDto: RegistryCreateInput,
    populate: Parameters<BaseService<ModelDocument>['create']>[1] = [],
  ): Promise<ModelDocument> {
    void populate;
    const lifecycle = createDto.lifecycle ?? ModelLifecycle.AVAILABLE;
    const data = this.splitModelData(
      createDto as unknown as Record<string, unknown>,
    );
    const isLegacy = lifecycle === ModelLifecycle.LEGACY;
    const isRetired = lifecycle === ModelLifecycle.RETIRED;
    data.lifecycle = lifecycle;
    data.isActive = !isRetired && (createDto.isActive ?? true);
    data.isDefault =
      lifecycle === ModelLifecycle.RECOMMENDED
        ? (createDto.isDefault ?? false)
        : false;
    data.isLegacy = isLegacy;
    if (!this.readString(data.endpoint)) {
      data.endpoint = createDto.key;
    }
    const created = await this.prisma.model.create({
      data: data as Prisma.ModelUncheckedCreateInput,
    });
    return projectRegistryModelDocument(created);
  }

  override async patch(
    id: string,
    updateDto: Partial<UpdateModelDto> | Record<string, unknown>,
    populate: Parameters<BaseService<ModelDocument>['patch']>[2] = [],
  ): Promise<ModelDocument> {
    void populate;
    const where = withPlatformTenantArm({ id }) as Prisma.ModelWhereUniqueInput;
    // tenant-scope-ignore: `id` plus the platform-or-active-tenant arm bound the registry row; org-owned rows of other tenants never match
    const existing = await this.prisma.model.findUnique({ where });
    const data = this.splitModelData(
      updateDto as Record<string, unknown>,
      getModelProviderConfig(existing),
    );
    // An operator edit to a platform model outlives the next catalog sync.
    if (existing && existing.organizationId === null) {
      data.operatorOverriddenFields = mergeOperatorOverriddenFields(
        existing,
        data,
      );
    }
    // tenant-scope-ignore: patch is bound to the id plus the platform-or-active-tenant arm from withPlatformTenantArm
    const updated = await this.prisma.model.update({
      data: data as Prisma.ModelUpdateInput,
      where,
    });
    return projectRegistryModelDocument(updated);
  }

  override async remove(id: string): Promise<ModelDocument | null> {
    if (!id) {
      throw new ValidationException('Document ID is required');
    }
    // tenant-scope-ignore: remove is bound to the id plus the platform-or-active-tenant arm from withPlatformTenantArm
    const removed = await this.prisma.model.update({
      data: { isDeleted: true },
      where: withPlatformTenantArm({ id }) as Prisma.ModelWhereUniqueInput,
    });
    return projectRegistryModelDocument(removed);
  }

  override async findAll(
    input: unknown,
    options: AggregationOptions,
  ): Promise<AggregatePaginateResult<ModelDocument>> {
    const where = this.getFindAllWhere(input, options);
    const dbWhere = this.normalizeWhereForModel(
      this.withRegistryVisibility(where),
    ) as Prisma.ModelWhereInput;
    const orderBy = this.getFindAllOrderBy(input, options);
    const page = options.page ?? 1;
    const limit = options.limit ?? 20;
    const isPaginated = options.pagination !== false;
    const [docs, totalDocs] = await Promise.all([
      // tenant-scope-ignore: withRegistryVisibility always sets isDeleted and restricts a supplied organizationId to org-or-global rows; the registry is intentionally global-plus-org, so scopedWhere would hide the platform catalog
      this.prisma.model.findMany({
        include: MODEL_REGISTRY_INCLUDE,
        orderBy,
        skip: isPaginated ? (page - 1) * limit : undefined,
        take: isPaginated ? limit : undefined,
        where: dbWhere,
      }),
      // tenant-scope-ignore: count reuses the same withRegistryVisibility where as the projected rows above
      this.prisma.model.count({ where: dbWhere }),
    ]);
    const normalizedDocs = docs.map((model) =>
      projectRegistryModelDocument(model),
    );
    const totalPages = isPaginated ? Math.ceil(totalDocs / limit) : 1;

    return {
      docs: normalizedDocs,
      hasNextPage: isPaginated ? page * limit < totalDocs : false,
      hasPrevPage: isPaginated ? page > 1 : false,
      limit: isPaginated ? limit : totalDocs,
      nextPage: isPaginated && page * limit < totalDocs ? page + 1 : null,
      page: isPaginated ? page : 1,
      pagingCounter: isPaginated ? (page - 1) * limit + 1 : 1,
      prevPage: isPaginated && page > 1 ? page - 1 : null,
      totalDocs,
      totalPages,
    };
  }

  /**
   * Bulk writes require an explicit organization. The platform registry uses
   * `organizationId: null` (see `touchDiscoveredModels`), so checking truthiness
   * would reject legitimate registry writes. An absent key widens the write to
   * every tenant. Reject `undefined` too because `normalizeWhere` drops it even
   * when the key is present.
   */
  override async patchAll(
    filter: Parameters<BaseService<ModelDocument>['patchAll']>[0],
    update: Parameters<BaseService<ModelDocument>['patchAll']>[1],
  ): Promise<{ modifiedCount: number }> {
    if (!this.isModelRecord(filter)) {
      throw new ValidationException('Filter criteria are required');
    }

    const organizationId = filter.organizationId;
    const hasValidScope =
      Object.hasOwn(filter, 'organizationId') &&
      (organizationId === null ||
        (typeof organizationId === 'string' &&
          organizationId.trim().length > 0));

    if (!hasValidScope) {
      throw new ValidationException(
        'organizationId is required for bulk model updates',
      );
    }

    return super.patchAll(filter, update);
  }

  async clearOtherDefaults(
    category: string,
    organizationId: string | null,
    exceptModelId: string,
  ): Promise<void> {
    if (organizationId === undefined) {
      throw new BadRequestException(
        'organizationId is required for bulk model updates',
      );
    }

    // tenant-scope-ignore: clearOtherDefaults names its organization (or the platform null) and withPlatformTenantArm adds the tenant proof; isDeleted is false
    await this.prisma.model.updateMany({
      data: { isDefault: false },
      where: withPlatformTenantArm({
        category,
        id: { not: exceptModelId },
        isDefault: true,
        isDeleted: false,
        organizationId,
      }),
    });
  }

  /**
   * Apply the lifecycle as the authoritative availability state while keeping
   * the historical booleans synchronized for older consumers. Registry review
   * remains an independent approval boundary for discovered provider rows.
   */
  async transitionLifecycle(
    modelId: string,
    lifecycle: ModelLifecycle,
  ): Promise<ModelDocument | null> {
    // Superadmin registry operation (the controller asserts it): the target may
    // be any registry row, so it runs outside the request tenant arm.
    return crossOrgUnsafe(
      async () => await this.applyLifecycleTransition(modelId, lifecycle),
    );
  }

  private async applyLifecycleTransition(
    modelId: string,
    lifecycle: ModelLifecycle,
  ): Promise<ModelDocument | null> {
    const existing = await this.findOne({ id: modelId });
    if (!existing) {
      return null;
    }

    const isLegacy = lifecycle === ModelLifecycle.LEGACY;
    const isRetired = lifecycle === ModelLifecycle.RETIRED;
    const reviewAllowsExecution =
      !existing.isDiscovered || existing.reviewStatus === 'approved';

    return this.patch(modelId, {
      isActive: !isRetired && reviewAllowsExecution,
      isDefault:
        lifecycle === ModelLifecycle.RECOMMENDED ? existing.isDefault : false,
      isLegacy,
      lifecycle,
    });
  }

  async touchDiscoveredModels(
    provider: ModelProvider,
    endpoints: string[],
    lastSyncedAt: Date,
  ): Promise<void> {
    await this.prisma.model.updateMany({
      data: { lastSyncedAt },
      where: {
        isDeleted: false,
        isDiscovered: true,
        endpoint: { in: endpoints },
        organizationId: null,
        provider,
      },
    });
  }

  async count(filter: Record<string, unknown>): Promise<number> {
    // tenant-scope-ignore: registry count: withPlatformTenantArm bounds it to platform plus the active tenant rows
    return this.prisma.model.count({
      where: this.normalizeWhereForModel(
        withPlatformTenantArm(filter),
      ) as Prisma.ModelWhereInput,
    });
  }

  async getProviderContracts(
    modelId: string,
  ): Promise<IModelProviderContracts | null> {
    const model = await this.findOne({ id: modelId });
    if (!model) {
      return null;
    }

    const versions = [
      model.reviewedProviderContractVersion,
      model.pendingProviderContractVersion,
    ].filter((version): version is string => Boolean(version));
    const contracts =
      versions.length > 0
        ? await this.prisma.modelProviderContract.findMany({
            where: { modelId, version: { in: versions } },
          })
        : [];
    const contractByVersion = new Map(
      contracts.map((contract) => [contract.version, contract]),
    );
    const toSnapshot = (
      version: string | null | undefined,
    ): IModelProviderContractSnapshot | null => {
      if (!version) {
        return null;
      }
      const contract = contractByVersion.get(version);
      if (!contract) {
        return null;
      }
      return {
        billingUnit: contract.billingUnit ?? undefined,
        conditionalDimensions: this.isModelRecord(
          contract.conditionalDimensions,
        )
          ? contract.conditionalDimensions
          : {},
        currency: contract.currency ?? undefined,
        discoveredAt: contract.discoveredAt,
        inputSchema: this.isModelRecord(contract.inputSchema)
          ? contract.inputSchema
          : {},
        lastSeenAt: contract.lastSeenAt,
        mappingStatus: contract.mappingStatus,
        outputSchema: this.isModelRecord(contract.outputSchema)
          ? contract.outputSchema
          : {},
        pricingType: contract.pricingType ?? undefined,
        reviewStatus: contract.reviewStatus,
        schemaFamily: contract.schemaFamily ?? undefined,
        unitPrice: contract.unitPrice ?? undefined,
        unsupportedReason: contract.unsupportedReason ?? undefined,
        version: contract.version,
      };
    };

    return {
      endpoint: model.endpoint,
      pending: toSnapshot(model.pendingProviderContractVersion),
      provider: model.provider,
      reviewed: toSnapshot(model.reviewedProviderContractVersion),
    };
  }

  async approveRegistryModel(
    modelId: string,
    updateDto: Partial<UpdateModelDto> = {},
    reviewedBy?: string,
  ): Promise<ModelDocument | null> {
    // Superadmin registry approval (the controller asserts it) on a
    // platform-global row.
    return crossOrgUnsafe(
      async () =>
        await this.applyRegistryApproval(modelId, updateDto, reviewedBy),
    );
  }

  private async applyRegistryApproval(
    modelId: string,
    updateDto: Partial<UpdateModelDto>,
    reviewedBy?: string,
  ): Promise<ModelDocument | null> {
    const existing = await this.findOne({ id: modelId });
    if (!existing) {
      return null;
    }

    const now = new Date();
    const pendingVersion = existing.pendingProviderContractVersion;
    const stored = pendingVersion
      ? await this.prisma.modelProviderContract.findUnique({
          where: {
            provider_endpoint_version: {
              endpoint: existing.endpoint,
              provider: existing.provider,
              version: pendingVersion,
            },
          },
        })
      : null;
    // A pending OpenRouter list price is approved on the pricing page, never as
    // part of the model: it carries no schema and stays pending here.
    const isTokenRatePending = isOpenRouterTokenRateContract(stored);
    const pendingContract = isTokenRatePending ? null : stored;

    const crunContract = validateProviderApprovalAndResolveCrunContract(
      isTokenRatePending
        ? { ...existing, pendingProviderContractVersion: null }
        : existing,
      pendingContract,
      updateDto.category,
    );

    const patch: RegistryReviewPatch = {
      ...updateDto,
      isActive: existing.lifecycle !== ModelLifecycle.RETIRED,
      isLegacy: false,
      reviewStatus: 'approved',
      reviewedAt: now,
      reviewedBy,
    };

    if (pendingContract) {
      patch.pendingProviderContractVersion = null;
      if (existing.provider !== ModelProvider.CRUN)
        patch.providerCostUsd =
          pendingContract.unitPriceMicros === null
            ? null
            : Number(pendingContract.unitPriceMicros) / 1_000_000;
      if (crunContract)
        Object.assign(patch, crunModelCatalogPatch(crunContract));
      patch.providerInputSchema = crunContract
        ? toPrismaJson(crunContract)
        : // Enums behind `allOf` refs are inlined: the OpenAPI document they
          // point into stays on the contract, not on the model row.
          ((isRecord(pendingContract.inputSchema) &&
          isRecord(pendingContract.openapi)
            ? inlineOpenapiInputSchema(
                pendingContract.inputSchema,
                pendingContract.openapi,
              )
            : pendingContract.inputSchema) as Prisma.InputJsonValue);
      if (!crunContract) {
        const pricing = parseContractReviewedPricing(existing, pendingContract);
        // Keep the actual observation date when a pending rate is approved.
        if (pricing && existing.provider === ModelProvider.REPLICATE)
          patch.providerPricingSyncedAt = pendingContract.lastSeenAt;
        // The schema fills only controls the row and the operator leave unset.
        Object.assign(
          patch,
          deriveUnsetCapabilityColumns(
            { ...existing, ...updateDto },
            pendingContract.inputSchema,
            isRecord(pendingContract.openapi) ? pendingContract.openapi : {},
            pricedResolutionValues(pricing?.rates),
          ),
        );
      }
      patch.providerSchemaFamily = pendingContract.schemaFamily as string;
      patch.providerSyncStatus = 'fresh';
      patch.pricingType = pendingContract.pricingType as string;
      patch.reviewedProviderContractVersion = pendingContract.version;
    }

    if (!existing.lastSyncedAt) patch.lastSyncedAt = now;

    if (!pendingContract) {
      return this.patch(modelId, patch);
    }

    const data = this.splitModelData(
      patch as Record<string, unknown>,
      getModelProviderConfig(existing),
    );
    data.operatorOverriddenFields = mergeOperatorOverriddenFields(
      existing,
      updateDto as Record<string, unknown>,
    );
    const updated = await this.prisma.$transaction(async (transaction) => {
      const nextModel = await transaction.model.update({
        data: data as Prisma.ModelUpdateInput,
        where: { id: modelId, isDeleted: false, organizationId: null },
      });
      await transaction.modelProviderContract.update({
        data: {
          reviewStatus: 'approved',
          reviewedAt: now,
          reviewedBy,
        },
        where: { id: pendingContract.id },
      });
      return nextModel;
    });
    return projectRegistryModelDocument(updated);
  }

  async rejectRegistryModel(
    modelId: string,
    params: { reason?: string; reviewedBy?: string } = {},
  ): Promise<ModelDocument | null> {
    // Superadmin registry rejection (the controller asserts it).
    return crossOrgUnsafe(async () => {
      const existing = await this.findOne({ id: modelId });
      if (!existing) {
        return null;
      }

      return this.patch(modelId, {
        isActive: false,
        isDefault: false,
        rejectionReason: params.reason,
        reviewStatus: 'rejected',
        reviewedAt: new Date(),
        reviewedBy: params.reviewedBy,
      } satisfies RegistryReviewPatch);
    });
  }

  async createFromTraining(training: TrainingDocument): Promise<ModelDocument> {
    const trainingId = this.getTrainingId(training);
    const organizationId = this.readString(training.organizationId);
    if (!organizationId) {
      throw new Error(`Training ${trainingId} is missing an organization`);
    }

    const existing = await this.prisma.model.findFirst({
      where: { isDeleted: false, organizationId, trainingId },
    });

    if (existing) {
      return projectRegistryModelDocument(existing);
    }

    const config = this.getTrainingConfig(training);
    // Replicate runs a trained model by its version, not the trainer or an id.
    const version =
      this.readString(config.trainedModelVersion) ??
      this.readString(config.model);
    if (!isTrainedModelVersion(version)) {
      throw new Error(`Training ${trainingId} has no runnable version`);
    }
    const trainingLabel = this.readString(training.label) ?? trainingId;
    const organizationSlug = await this.resolveOrganizationSlug(organizationId);
    const trainingSlug = this.slugify(trainingLabel) || trainingId;
    const parentModelKey = this.getTrainingModelKey(training);
    const parentModel = parentModelKey
      ? await this.findOne({ key: parentModelKey })
      : null;

    return this.create(
      buildTrainedModelCreateInput({
        category:
          this.readModelCategory(parentModel?.category) ??
          this.readModelCategory(config.category) ??
          ModelCategory.IMAGE,
        label: trainingLabel,
        organizationId,
        organizationSlug,
        parentFeatures: this.readStringArray(parentModel?.supportsFeatures),
        parentModelId: parentModel?.id,
        trainingId,
        trainingSlug,
        triggerWord:
          this.readString(config.trigger) ?? this.readString(training.trigger),
        version,
      }),
    );
  }

  /**
   * Find all active models (for use in organization settings initialization)
   */
  async findAllActive(
    filter?: Record<string, unknown>,
  ): Promise<ModelDocument[]> {
    const dbWhere = this.normalizeWhereForModel(
      withPlatformTenantArm({
        isActive: true,
        isDeleted: false,
        isProviderVariant: false,
        ...(filter ?? {}),
      }),
    );
    // tenant-scope-ignore: registry reads are platform plus the active tenant: withPlatformTenantArm adds the tenant arm, and isDeleted is set in the where above
    const models = await this.prisma.model.findMany({
      where: dbWhere as Prisma.ModelWhereInput,
      include: MODEL_REGISTRY_INCLUDE,
    });

    return models.map((model) => projectRegistryModelDocument(model));
  }

  async findAvailableModels(
    params: FindAvailableModelsParams = {},
  ): Promise<ModelDocument[]> {
    const where: Record<string, unknown> = {
      ...(params.category ? { category: params.category } : {}),
      ...(params.enabledModelIds ? { id: { in: params.enabledModelIds } } : {}),
      isProviderVariant: false,
      isActive: params.isActive ?? true,
      isDeleted: false,
    };

    Object.assign(where, platformOrTenantScope(params.organizationId));

    // tenant-scope-ignore: registry reads are platform plus the active tenant: platformOrTenantScope adds the tenant arm, and isDeleted is set in the where above
    const models = await this.prisma.model.findMany({
      where: where as Prisma.ModelWhereInput,
      include: MODEL_REGISTRY_INCLUDE,
    });

    return models.map((model) => projectRegistryModelDocument(model));
  }

  /**
   * True when an operator retired the provider (`retiredAt` on its routing
   * setting): its models stay retired and none is approved until it is
   * restored.
   */
  async isProviderRetired(provider: string): Promise<boolean> {
    const setting = await this.prisma.providerRoutingSetting.findUnique({
      select: { retiredAt: true },
      where: { provider },
    });
    return Boolean(setting?.retiredAt);
  }
}
