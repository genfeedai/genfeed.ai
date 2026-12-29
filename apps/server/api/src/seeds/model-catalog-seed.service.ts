import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { isCloudDeployment } from '@genfeedai/config';
import { ModelLifecycle } from '@genfeedai/contracts';
import {
  CLOUD_QUALITY_IMAGE_MODEL_KEY,
  getModelCatalogForDeployment,
  isRetiredAgentChatModel,
  isRetiredGenerationModel,
  type ModelCatalogSeedEntry,
  RETIRED_GENERATION_ENDPOINTS,
  shouldUseLowestCostModelDefaults,
} from '@genfeedai/contracts/constants';
import type { Prisma } from '@genfeedai/prisma';
import { ConfigService } from '@libs/config/config.service';
import { LoggerService } from '@libs/logger/logger.service';
import { platformTenantProof } from '@libs/prisma/platform-scope';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

export type ModelCatalogSeedResult = {
  unchanged: number;
  written: number;
};

type ModelRetirementRow = {
  isActive: boolean;
  isHighlighted: boolean;
  isPublic: boolean;
  key: string;
};

export type ModelRetirementReport = {
  applied: boolean;
  retired: ModelRetirementRow[];
  skippedDefaults: string[];
};

type ModelUpsertOutcome = 'created' | 'unchanged' | 'written';

type ExistingModelRow = {
  operatorOverriddenFields?: string[];
  aspectRatios: unknown;
  capabilities: unknown;
  category: unknown;
  config: unknown;
  cost: unknown;
  costPerUnit: unknown;
  costTier: unknown;
  defaultAspectRatio: unknown;
  defaultDuration: unknown;
  description: unknown;
  draftModelKeys: unknown;
  durations: unknown;
  endpoint: unknown;
  externalId: unknown;
  hasAudioToggle: unknown;
  hasDurationEditing: unknown;
  hasEndFrame: unknown;
  hasInterpolation: unknown;
  hasNativeExtend: unknown;
  hasResolutionOptions: unknown;
  hasSpeech: unknown;
  hasVideoReferences: unknown;
  id: string;
  inputCostPerMillionTokens: unknown;
  isActive: boolean;
  isBatchSupported: unknown;
  isDefault: boolean;
  isDeleted: boolean;
  isDiscovered: boolean;
  isFree: unknown;
  isImagenModel: unknown;
  isLegacy: boolean;
  isPublic: boolean;
  isReferencesMandatory: unknown;
  label: unknown;
  lifecycle: string;
  maxOutputs: unknown;
  maxReferences: unknown;
  maxVideoReferences: unknown;
  minCost: unknown;
  outputCostPerMillionTokens: unknown;
  pricingType: unknown;
  provider: unknown;
  providerCostUsd: unknown;
  qualityTier: unknown;
  recommendedFor: unknown;
  reviewStatus: unknown;
  speedTier: unknown;
  supportsFeatures: unknown;
  usesOrientation: unknown;
};

const EXISTING_MODEL_SELECT = {
  operatorOverriddenFields: true,
  aspectRatios: true,
  capabilities: true,
  category: true,
  config: true,
  cost: true,
  costPerUnit: true,
  costTier: true,
  defaultAspectRatio: true,
  defaultDuration: true,
  description: true,
  draftModelKeys: true,
  durations: true,
  endpoint: true,
  externalId: true,
  hasAudioToggle: true,
  hasDurationEditing: true,
  hasEndFrame: true,
  hasInterpolation: true,
  hasNativeExtend: true,
  hasResolutionOptions: true,
  hasSpeech: true,
  hasVideoReferences: true,
  id: true,
  inputCostPerMillionTokens: true,
  isActive: true,
  isBatchSupported: true,
  isDefault: true,
  isDeleted: true,
  isDiscovered: true,
  isFree: true,
  isImagenModel: true,
  isLegacy: true,
  isPublic: true,
  isReferencesMandatory: true,
  label: true,
  lifecycle: true,
  maxOutputs: true,
  maxReferences: true,
  maxVideoReferences: true,
  minCost: true,
  outputCostPerMillionTokens: true,
  pricingType: true,
  provider: true,
  providerCostUsd: true,
  qualityTier: true,
  recommendedFor: true,
  reviewStatus: true,
  speedTier: true,
  supportsFeatures: true,
  usesOrientation: true,
} as const;

@Traced()
@Injectable()
export class ModelCatalogSeedService {
  private readonly context = 'ModelCatalogSeedService';

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
    private readonly configService: ConfigService,
  ) {}

  private resolveSeedCatalog(): readonly ModelCatalogSeedEntry[] {
    const isCloud = isCloudDeployment();
    return getModelCatalogForDeployment(
      !shouldUseLowestCostModelDefaults({
        isCloud,
        nodeEnv: this.configService.get('NODE_ENV'),
      }),
    );
  }

  async reconcileCatalog(
    catalog: readonly ModelCatalogSeedEntry[] = this.resolveSeedCatalog(),
  ): Promise<ModelCatalogSeedResult> {
    let written = 0;
    let unchanged = 0;
    const failedKeys: string[] = [];

    for (const entry of catalog) {
      try {
        const outcome = await this.upsertEntry(entry);
        if (outcome === 'unchanged') {
          unchanged += 1;
          continue;
        }
        written += 1;
      } catch (error) {
        failedKeys.push(entry.key);
        this.logger.error(
          `Model catalog entry failed to reconcile: ${entry.key}`,
          error instanceof Error ? error : new Error(String(error)),
          this.context,
        );
      }
    }

    if (failedKeys.length > 0) {
      throw new Error(
        `Model catalog reconcile failed for: ${failedKeys.join(', ')}`,
      );
    }

    this.logger.log(
      `Model catalog reconciled (written=${written}, unchanged=${unchanged})`,
      this.context,
    );

    return { unchanged, written };
  }

  /**
   * Run after the replacement catalog, prices and shipped presets are ready.
   * Keep the original rows and contracts for history. Only a platform pin
   * moves. A failure to install its replacement rolls back the retirement.
   */
  async retireGenerationRegistrations(): Promise<number> {
    return this.prisma.$transaction(
      async (tx) => {
        // tenant-scope-ignore: platform registry only, including hidden provider variants
        // sql-risk-audit: ignore unbounded-read -- filtered by the retired generation endpoint families
        const rows = await tx.model.findMany({
          where: {
            AND: platformTenantProof(),
            organizationId: null,
            isDeleted: false,
            OR: RETIRED_GENERATION_ENDPOINTS.flatMap((endpoint) => [
              ...[endpoint, `fal/${endpoint}`].flatMap((key) => [
                { key },
                { key: { startsWith: `${key}/` } },
                { key: { startsWith: `${key}:` } },
              ]),
              { endpoint },
              { endpoint: { startsWith: `${endpoint}/` } },
              { endpoint: { startsWith: `${endpoint}:` } },
            ]),
          },
          select: { id: true, category: true, isDefault: true },
        });
        if (!rows.length) return 0;
        const ids = rows.map((row) => row.id);
        const offers = await tx.modelProviderOffer.updateMany({
          where: {
            isActive: true,
            OR: [
              { modelId: { in: ids }, model: { organizationId: null } },
              {
                executionModelId: { in: ids },
                executionModel: { organizationId: null },
              },
            ],
          },
          data: { isActive: false },
        });
        // tenant-scope-ignore: never rewrite tenant choices or remove historical rows
        const retired = await tx.model.updateMany({
          where: {
            AND: platformTenantProof(),
            id: { in: ids },
            organizationId: null,
            isDeleted: false,
            OR: [
              { lifecycle: { not: ModelLifecycle.RETIRED } },
              { isActive: true },
              { isDefault: true },
              { isPublic: true },
              { isHighlighted: true },
            ],
          },
          data: {
            isActive: false,
            isDefault: false,
            isPublic: false,
            isHighlighted: false,
            lifecycle: ModelLifecycle.RETIRED,
          },
        });
        let written = offers.count + retired.count;
        for (const row of rows.filter((entry) => entry.isDefault)) {
          const replacement =
            row.category === 'image'
              ? CLOUD_QUALITY_IMAGE_MODEL_KEY
              : this.resolveSeedCatalog().find(
                  (entry) => entry.category === row.category && entry.isDefault,
                )?.key;
          if (!replacement)
            throw new Error(`No replacement default for ${row.category}`);
          // tenant-scope-ignore: the replacement is a platform category default
          await tx.model.update({
            where: {
              AND: platformTenantProof(),
              key: replacement,
              category: row.category,
              organizationId: null,
              isDeleted: false,
              isActive: true,
              isPublic: true,
              isProviderVariant: false,
              isLegacy: false,
              lifecycle: ModelLifecycle.RECOMMENDED,
            },
            data: { isDefault: true },
          });
          written++;
        }
        return written;
      },
      { isolationLevel: 'Serializable' },
    );
  }

  /**
   * Manual cleanup, separate from terminal generation retirement during deploy.
   * Two kinds of registry rows are reconciled:
   * - a catalog RETIRED row, always;
   * - any other catalog row seeded inactive, only while the stored row is
   *   unpriced (cost 0), so a model an operator priced and switched on by hand
   *   stays.
   * A row holding a category default is reported and left, because clearing it
   * would leave the category with no default. `isLive` false only reports.
   */
  async retireInactiveCatalogRows(
    isLive: boolean,
    catalog: readonly ModelCatalogSeedEntry[] = this.resolveSeedCatalog(),
  ): Promise<ModelRetirementReport> {
    const retiredKeys = new Set<string>();
    const unpricedKeys = new Set<string>();
    for (const entry of catalog) {
      if (entry.lifecycle === ModelLifecycle.RETIRED) {
        retiredKeys.add(entry.key);
      } else if (!entry.isActive) {
        unpricedKeys.add(entry.key);
      }
    }

    // tenant-scope-ignore: platform registry rows only (organizationId null)
    // sql-risk-audit: ignore unbounded-read -- Bounded by the retired and unpriced key sets and the platform-row filter; one-off operator seed, not a request path.
    const rows = await this.prisma.model.findMany({
      orderBy: { key: 'asc' },
      select: {
        cost: true,
        isActive: true,
        isDefault: true,
        isHighlighted: true,
        isPublic: true,
        key: true,
      },
      where: {
        isDeleted: false,
        key: { in: [...retiredKeys, ...unpricedKeys] },
        organizationId: null,
        OR: [{ isActive: true }, { isHighlighted: true }, { isPublic: true }],
      },
    });

    const retired: ModelRetirementRow[] = [];
    const skippedDefaults: string[] = [];
    for (const row of rows) {
      const isUnpricedOnly = !retiredKeys.has(row.key);
      if (isUnpricedOnly && asNumber(row.cost) !== 0) continue;
      if (row.isDefault) {
        skippedDefaults.push(row.key);
        continue;
      }
      retired.push({
        isActive: row.isActive,
        isHighlighted: row.isHighlighted,
        isPublic: row.isPublic,
        key: row.key,
      });
    }

    if (isLive && retired.length > 0) {
      // tenant-scope-ignore: platform registry rows only (organizationId null)
      await this.prisma.model.updateMany({
        data: { isActive: false, isHighlighted: false, isPublic: false },
        where: {
          isDeleted: false,
          key: { in: retired.map((row) => row.key) },
          organizationId: null,
        },
      });
    }

    this.logger.log(
      `Model registry retirement ${isLive ? 'applied' : 'dry run'}: ${retired.length} row(s), ${skippedDefaults.length} default(s) left`,
      this.context,
    );

    return { applied: isLive, retired, skippedDefaults };
  }

  /**
   * Fields the seed owns outright — labels, categories, capability metadata.
   * Rewritten on every sync so a catalogue correction reaches existing rows.
   * `lifecycle` is written by `upsertEntry`, which lets an operator demotion
   * survive; activation (`isActive`, `isPublic`, `isDefault`) is deliberately
   * not here — see `upsertEntry`.
   */
  // Plain scalar values only — inferred so the same shape spreads into both
  // ModelCreateInput and ModelUpdateInput without update-operation unions.
  private buildSharedFields(entry: ModelCatalogSeedEntry) {
    return {
      category: entry.category,
      description: entry.description,
      label: entry.label,
      provider: entry.provider,
      ...(entry.aspectRatios ? { aspectRatios: [...entry.aspectRatios] } : {}),
      ...(entry.capabilities ? { capabilities: [...entry.capabilities] } : {}),
      ...(entry.config ? { config: entry.config } : {}),
      ...(entry.costTier ? { costTier: entry.costTier } : {}),
      ...(entry.qualityTier ? { qualityTier: entry.qualityTier } : {}),
      ...(entry.speedTier ? { speedTier: entry.speedTier } : {}),
      ...(entry.defaultAspectRatio
        ? { defaultAspectRatio: entry.defaultAspectRatio }
        : {}),
      ...(entry.defaultDuration != null
        ? { defaultDuration: entry.defaultDuration }
        : {}),
      // Always written, so a sibling the catalog drops is cleared from the row.
      draftModelKeys: [...(entry.draftModelKeys ?? [])],
      ...(entry.durations ? { durations: [...entry.durations] } : {}),
      ...(entry.externalId ? { externalId: entry.externalId } : {}),
      // Capability flags are always written: one the catalog stops stating is
      // cleared to null (unset), not left on the row as a stale `true`.
      hasAudioToggle: entry.hasAudioToggle ?? null,
      hasDurationEditing: entry.hasDurationEditing ?? null,
      hasEndFrame: entry.hasEndFrame ?? null,
      hasInterpolation: entry.hasInterpolation ?? null,
      hasNativeExtend: entry.hasNativeExtend ?? null,
      hasResolutionOptions: entry.hasResolutionOptions ?? null,
      hasSpeech: entry.hasSpeech ?? null,
      hasVideoReferences: entry.hasVideoReferences ?? null,
      ...(entry.inputCostPerMillionTokens != null
        ? { inputCostPerMillionTokens: entry.inputCostPerMillionTokens }
        : {}),
      isBatchSupported: entry.isBatchSupported ?? null,
      isImagenModel: entry.isImagenModel ?? null,
      isReferencesMandatory: entry.isReferencesMandatory ?? null,
      ...(entry.maxOutputs != null ? { maxOutputs: entry.maxOutputs } : {}),
      ...(entry.maxReferences != null
        ? { maxReferences: entry.maxReferences }
        : {}),
      ...(entry.maxVideoReferences != null
        ? { maxVideoReferences: entry.maxVideoReferences }
        : {}),
      ...(entry.outputCostPerMillionTokens != null
        ? { outputCostPerMillionTokens: entry.outputCostPerMillionTokens }
        : {}),
      ...(entry.recommendedFor
        ? { recommendedFor: [...entry.recommendedFor] }
        : {}),
      ...(entry.supportsFeatures
        ? { supportsFeatures: [...entry.supportsFeatures] }
        : {}),
      usesOrientation: entry.usesOrientation ?? null,
    };
  }

  /**
   * Exactly one default per category (`models_global_default_category_key`).
   * Demote every other row's `isDefault` *before* this entry is allowed to
   * claim it, or the partial unique index rejects the write. The index
   * ignores `isActive`, so a disabled-but-not-deleted row can still hold the
   * flag and must be cleared too.
   */
  private async demoteOtherCategoryDefaults(
    entry: ModelCatalogSeedEntry,
  ): Promise<void> {
    // tenant-scope-ignore: platform registry has no organizationId
    await this.prisma.model.updateMany({
      data: { isDefault: false },
      where: {
        category: entry.category,
        isDefault: true,
        isDeleted: false,
        key: { not: entry.key },
      },
    });
  }

  /**
   * Whether an *existing* row should have `isDefault` written on this sync.
   *
   * When the catalog does name this key as the default, the seed still only
   * self-heals: it reclaims the pin when the category has no usable
   * (active, non-deleted, non-legacy) default at all, and otherwise leaves
   * whatever already holds the pin — this row or another — untouched. A pin
   * held by a retired agent-chat key is the old seeded default, not an
   * operator's choice, so the catalog default takes it.
   */
  private async resolveUpdateIsDefault(
    entry: ModelCatalogSeedEntry,
  ): Promise<boolean> {
    // tenant-scope-ignore: platform registry has no organizationId
    const activeDefault = await this.prisma.model.findFirst({
      select: { key: true },
      where: {
        category: entry.category,
        isActive: true,
        isDefault: true,
        isDeleted: false,
        isLegacy: false,
      },
    });

    if (!activeDefault || isRetiredAgentChatModel(activeDefault.key)) {
      return true;
    }

    return activeDefault.key === entry.key;
  }

  // The operator's hide flag survives catalog updates, but still allows a
  // further demotion to LEGACY or RETIRED.
  private isLifecyclePinnedByOperator(
    existingRow: ExistingModelRow | null,
    entry: ModelCatalogSeedEntry,
  ): boolean {
    return (
      existingRow?.isLegacy === true &&
      entry.lifecycle !== ModelLifecycle.LEGACY &&
      entry.lifecycle !== ModelLifecycle.RETIRED
    );
  }

  // Keep the original row and price until the deploy finalizer retires
  // all registrations together. An alias can already own the endpoint.
  private async hasRetiringRegistration(
    entry: ModelCatalogSeedEntry,
    existingRow: ExistingModelRow | null,
  ): Promise<boolean> {
    if (!isRetiredGenerationModel(entry.key)) return false;
    if (existingRow) return true;
    // tenant-scope-ignore: platform provider registration
    const alias = await this.prisma.model.findFirst({
      where: {
        AND: platformTenantProof(),
        organizationId: null,
        provider: entry.provider,
        endpoint: entry.endpoint ?? entry.key,
      },
      select: { id: true },
    });
    return Boolean(alias);
  }

  // Even an inactive default occupies the unique slot. Install a missing
  // replacement without claiming the slot before the transaction.
  private async hasRetiringDefault(category: string): Promise<boolean> {
    // tenant-scope-ignore: platform category default only
    const pin = await this.prisma.model.findFirst({
      where: {
        AND: platformTenantProof(),
        organizationId: null,
        category,
        isDeleted: false,
        isDefault: true,
      },
      select: { key: true, endpoint: true },
    });
    return (
      isRetiredGenerationModel(pin?.key) ||
      isRetiredGenerationModel(pin?.endpoint)
    );
  }

  private async upsertEntry(
    entry: ModelCatalogSeedEntry,
  ): Promise<ModelUpsertOutcome> {
    const shared = this.buildSharedFields(entry);

    const createData: Prisma.ModelCreateInput = {
      ...shared,
      category: entry.category,
      cost: entry.cost,
      description: entry.description,
      isActive: entry.isActive,
      isDefault: entry.isDefault ?? false,
      isDiscovered: false,
      isHighlighted: entry.isHighlighted ?? false,
      isFree: entry.isFree ?? false,
      isLegacy: false,
      isPublic: entry.isPublic ?? true,
      lifecycle: entry.lifecycle,
      endpoint: entry.endpoint ?? entry.key,
      key: entry.key,
      label: entry.label,
      provider: entry.provider,
      ...(entry.costPerUnit != null ? { costPerUnit: entry.costPerUnit } : {}),
      ...(entry.minCost != null ? { minCost: entry.minCost } : {}),
      ...(entry.pricingType ? { pricingType: entry.pricingType } : {}),
      ...(entry.providerCostUsd != null
        ? { providerCostUsd: entry.providerCostUsd }
        : {}),
    };

    // tenant-scope-ignore: platform registry has no organizationId; `key` is its only unique index
    const existingRow = (await this.prisma.model.findUnique({
      select: EXISTING_MODEL_SELECT,
      where: { key: entry.key },
    })) as ExistingModelRow | null;
    // Retirement is terminal, even for a catalog default or a zero-cost
    // draft that first curation would otherwise switch back on.
    if (existingRow?.lifecycle === ModelLifecycle.RETIRED) return 'unchanged';
    if (await this.hasRetiringRegistration(entry, existingRow))
      return 'unchanged';
    if (
      entry.isDefault &&
      (entry.category === 'image' ||
        entry.category === 'video' ||
        entry.category === 'text') &&
      (await this.hasRetiringDefault(entry.category))
    ) {
      createData.isDefault = false;
    }

    // Fields an operator edited on this row stay theirs: the sync stops
    // writing them, so an approval or correction survives the next deploy.
    const sharedForUpdate = withoutOperatorOverrides(shared, existingRow);
    const updateData: Prisma.ModelUpdateInput = {
      ...sharedForUpdate,
      ...(entry.endpoint ? { endpoint: entry.endpoint } : {}),
      ...(this.isLifecyclePinnedByOperator(existingRow, entry)
        ? {}
        : { lifecycle: entry.lifecycle }),
      isDeleted: false,
      ...(entry.cost > 0 || entry.isFree ? { cost: entry.cost } : {}),
      ...(entry.isFree ? { isFree: true } : {}),
      ...(entry.costPerUnit != null ? { costPerUnit: entry.costPerUnit } : {}),
      ...(entry.minCost != null ? { minCost: entry.minCost } : {}),
      ...(entry.pricingType ? { pricingType: entry.pricingType } : {}),
      ...(entry.providerCostUsd != null
        ? { providerCostUsd: entry.providerCostUsd }
        : {}),
    };

    if (!existingRow) {
      if (createData.isDefault) {
        await this.demoteOtherCategoryDefaults(entry);
      }
    } else {
      const targetIsDefault = createData.isDefault
        ? await this.resolveUpdateIsDefault(entry)
        : undefined;
      const isDiscoveredDraft = existingRow.isDiscovered === true;
      // A superadmin rejection leaves `isDiscovered` true. Curating it would flip
      // it to routable (the router gates on `!isDiscovered`), undoing the review.
      const isRejectedByReview = existingRow.reviewStatus === 'rejected';
      const isFirstCuration =
        entry.isActive &&
        entry.cost > 0 &&
        !isRejectedByReview &&
        (asNumber(existingRow.cost) === 0 || isDiscoveredDraft);
      let hasOperatorFieldWrite = false;

      if (targetIsDefault !== undefined) {
        const alreadyHoldsPin =
          existingRow.isDefault === targetIsDefault &&
          (!targetIsDefault ||
            (existingRow.isActive === true &&
              existingRow.isDiscovered === false &&
              existingRow.isPublic === true));
        if (!alreadyHoldsPin) {
          if (targetIsDefault) {
            await this.demoteOtherCategoryDefaults(entry);
            updateData.isActive = true;
            updateData.isDiscovered = false;
            updateData.isPublic = true;
          }
          updateData.isDefault = targetIsDefault;
          hasOperatorFieldWrite = true;
        }
      }

      if (isFirstCuration) {
        const alreadyActivated =
          existingRow.isActive === true &&
          existingRow.isPublic === (entry.isPublic ?? true) &&
          existingRow.isDiscovered === false;
        if (!alreadyActivated) {
          updateData.isActive = true;
          updateData.isDiscovered = false;
          updateData.isPublic = entry.isPublic ?? true;
          hasOperatorFieldWrite = true;
        }
      }
      if (
        !hasOperatorFieldWrite &&
        this.isSeedOwnedSnapshotMatch(existingRow, entry, sharedForUpdate)
      ) {
        return 'unchanged';
      }
    }

    // tenant-scope-ignore: the seeded catalog is the platform-wide registry (organizationId null) and `key` is its only unique index
    await this.prisma.model.upsert({
      create: createData,
      update: updateData,
      where: { key: entry.key },
    });
    return existingRow ? 'written' : 'created';
  }

  private isSeedOwnedSnapshotMatch(
    row: ExistingModelRow,
    entry: ModelCatalogSeedEntry,
    shared: Partial<ReturnType<ModelCatalogSeedService['buildSharedFields']>>,
  ): boolean {
    if (row.isDeleted) return false;
    for (const [key, value] of Object.entries(shared)) {
      if (!sameJson(row[key as keyof ExistingModelRow], value)) return false;
    }
    if (
      !this.isLifecyclePinnedByOperator(row, entry) &&
      !sameJson(row.lifecycle, entry.lifecycle)
    ) {
      return false;
    }
    if (entry.endpoint && !sameJson(row.endpoint, entry.endpoint)) return false;
    if ((entry.cost > 0 || entry.isFree) && asNumber(row.cost) !== entry.cost) {
      return false;
    }
    if (entry.isFree && row.isFree !== true) return false;
    if (
      entry.costPerUnit != null &&
      asNumber(row.costPerUnit) !== entry.costPerUnit
    ) {
      return false;
    }
    if (entry.minCost != null && asNumber(row.minCost) !== entry.minCost) {
      return false;
    }
    if (entry.pricingType && !sameJson(row.pricingType, entry.pricingType)) {
      return false;
    }
    if (
      entry.providerCostUsd != null &&
      asNumber(row.providerCostUsd) !== entry.providerCostUsd
    ) {
      return false;
    }
    return true;
  }
}

/** The seed-owned fields minus those an operator overrode on the row. */
function withoutOperatorOverrides<T extends Record<string, unknown>>(
  shared: T,
  row: ExistingModelRow | null,
): Partial<T> {
  const overridden = new Set(row?.operatorOverriddenFields ?? []);
  if (overridden.size === 0) return shared;
  return Object.fromEntries(
    Object.entries(shared).filter(([key]) => !overridden.has(key)),
  ) as Partial<T>;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return value;
  if (typeof value === 'bigint') return Number(value);
  if (
    value !== null &&
    typeof value === 'object' &&
    'toNumber' in value &&
    typeof value.toNumber === 'function'
  ) {
    return value.toNumber();
  }
  return undefined;
}

function sameJson(left: unknown, right: unknown): boolean {
  return (
    JSON.stringify(normalizeJson(left)) === JSON.stringify(normalizeJson(right))
  );
}

function normalizeJson(value: unknown): unknown {
  if (value == null) return null;
  const numeric = asNumber(value);
  if (numeric !== undefined && (typeof value !== 'object' || value === null)) {
    return numeric;
  }
  if (
    value !== null &&
    typeof value === 'object' &&
    'toNumber' in value &&
    typeof value.toNumber === 'function'
  ) {
    return value.toNumber();
  }
  if (Array.isArray(value)) return value.map(normalizeJson);
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, nested]) => [key, normalizeJson(nested)]),
    );
  }
  return value;
}
