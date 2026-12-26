/**
 * Runtime agent-chat model catalogue — reads the `models` registry only.
 *
 * Seed input still lives in `@genfeedai/contracts/constants` (`AGENT_CHAT_MODELS` →
 * `UNIFIED_MODEL_CATALOG` → ModelCatalogSeedService). After seed, pickers,
 * defaults, round costs, and key resolution must not re-read that list.
 */

import { RetiredModelException } from '@api/helpers/exceptions/retired-model/retired-model.exception';
import { normalizeResponseModel } from '@api/services/agent-orchestrator/utils/agent-response-model.util';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { ModelCategory, ModelLifecycle } from '@genfeedai/contracts';
import {
  AGENT_CHAT_CAPABILITY,
  AGENT_CHAT_MODEL_KEYS,
  AGENT_FALLBACK_ROUND_CREDITS,
  type AgentChatModelPricing,
  type AgentTokenUsage,
  calculateAgentExactCredits,
  calculateAgentProviderCostUsd,
  DEFAULT_AGENT_CHAT_MODEL_KEY,
  estimateAgentMessageCredits,
  getAgentChatModel,
  NON_WRITING_MODEL_CAPABILITIES,
  REASONING_FEATURE,
} from '@genfeedai/contracts/constants';
import { getRuntimeAgentChatMarginMultiplier } from '@genfeedai/pricing';
import { LoggerService } from '@libs/logger/logger.service';
import { BrandGuardedMap } from '@libs/prisma/brand-limit.context';
import { crossOrgUnsafe } from '@libs/prisma/tenant-context';
import { Traced } from '@libs/tracing/traced';
import { Injectable, type OnModuleInit } from '@nestjs/common';

export interface AgentChatRegistryRow {
  cost: number;
  /** The model's own name at its provider, when it differs from `key`. */
  externalId?: string | null;
  isActive: boolean;
  isDefault: boolean;
  isFree: boolean;
  /** Registry row advertises the reasoning feature. Tier mapping prefers these for `complex`. */
  isReasoning: boolean;
  key: string;
  label: string;
  /** Registry $/1M token list price; null when the row carries none. */
  pricing: AgentChatModelPricing | null;
  provider: string;
  lifecycle: ModelLifecycle;
  isDiscovered: boolean;
  reviewStatus: string | null;
}

const CACHE_TTL_MS = 30_000;

export interface AgentRoundPricingInput extends AgentTokenUsage {
  requestedModel: string;
  /** Organization whose own text models may price this round. */
  organizationId?: string | null;
  /** Model that answered, normalized to its registry key when known. */
  responseModel?: string;
}

/**
 * Prices a completed agent round. Implemented by the registry; the round
 * reservation helper settles through it.
 */
export interface AgentRoundPricer {
  calculateRoundProviderCostUsd(input: AgentRoundPricingInput): Promise<number>;
  toRoundCredits(providerCostUsd: number): number;
}

function toRowPricing(
  input: number | null,
  output: number | null,
): AgentChatModelPricing | null {
  if (
    typeof input !== 'number' ||
    typeof output !== 'number' ||
    !Number.isFinite(input) ||
    !Number.isFinite(output)
  ) {
    return null;
  }
  return { completionPerMillion: output, promptPerMillion: input };
}

function toDomainLifecycle(value: string): ModelLifecycle {
  switch (value) {
    case ModelLifecycle.RECOMMENDED:
      return ModelLifecycle.RECOMMENDED;
    case ModelLifecycle.LEGACY:
      return ModelLifecycle.LEGACY;
    case ModelLifecycle.RETIRED:
      return ModelLifecycle.RETIRED;
    default:
      return ModelLifecycle.AVAILABLE;
  }
}

const MAX_ORG_MODELS = 100;
const MAX_CACHED_ORGS = 500;
const EMPTY_ROWS: ReadonlyMap<string, AgentChatRegistryRow> = new Map();

const AGENT_CHAT_ROW_FILTER = [
  { capabilities: { has: AGENT_CHAT_CAPABILITY } },
  { recommendedFor: { has: AGENT_CHAT_CAPABILITY } },
];

const REGISTRY_ROW_SELECT = {
  cost: true,
  externalId: true,
  isActive: true,
  isDefault: true,
  isDiscovered: true,
  inputCostPerMillionTokens: true,
  isFree: true,
  key: true,
  label: true,
  outputCostPerMillionTokens: true,
  provider: true,
  lifecycle: true,
  reviewStatus: true,
  supportsFeatures: true,
} as const;

interface StoredRegistryRow {
  cost: number;
  externalId: string | null;
  isActive: boolean;
  isDefault: boolean;
  isDiscovered: boolean;
  inputCostPerMillionTokens: number | null;
  isFree: boolean;
  key: string;
  label: string;
  outputCostPerMillionTokens: number | null;
  provider: string;
  lifecycle: string;
  reviewStatus: string | null;
  supportsFeatures: string[];
}

function toRegistryRow(row: StoredRegistryRow): AgentChatRegistryRow {
  return {
    cost: row.cost,
    externalId: row.externalId,
    isActive: row.isActive,
    isDefault: row.isDefault,
    isDiscovered: row.isDiscovered,
    isFree: row.isFree,
    isReasoning: row.supportsFeatures.includes(REASONING_FEATURE),
    key: row.key,
    label: row.label,
    pricing: toRowPricing(
      row.inputCostPerMillionTokens,
      row.outputCostPerMillionTokens,
    ),
    provider: row.provider,
    lifecycle: toDomainLifecycle(row.lifecycle),
    reviewStatus: row.reviewStatus,
  };
}

@Traced()
@Injectable()
export class AgentChatModelRegistryService
  implements OnModuleInit, AgentRoundPricer
{
  private readonly context = { service: AgentChatModelRegistryService.name };
  private byKey = new Map<string, AgentChatRegistryRow>();
  private loadedAt = 0;
  private loadPromise: Promise<void> | null = null;
  private readonly orgCache = new BrandGuardedMap<
    string,
    { loadedAt: number; rows: ReadonlyMap<string, AgentChatRegistryRow> }
  >();

  constructor(
    private readonly prisma: PrismaService,
    private readonly logger: LoggerService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.refresh();
  }

  async refresh(): Promise<void> {
    // The registry is one process-wide cache shared by every tenant, and a
    // lazy refresh can fire inside any request: it must read the platform rows
    // only, never a tenant-widened set.
    const rows = await crossOrgUnsafe(
      async () =>
        // tenant-scope-ignore: platform-wide model registry (organizationId null)
        await this.prisma.model.findMany({
          select: REGISTRY_ROW_SELECT,
          where: {
            category: ModelCategory.TEXT,
            isDeleted: false,
            organizationId: null,
            OR: AGENT_CHAT_ROW_FILTER,
          },
        }),
    );

    const next = new Map<string, AgentChatRegistryRow>();
    for (const row of rows) {
      next.set(row.key, toRegistryRow(row));
    }

    this.byKey = next;
    this.loadedAt = Date.now();

    if (next.size === 0) {
      this.logger.warn(
        'Agent chat model registry is empty — seed the model catalog',
        this.context,
      );
    }
  }

  /**
   * The text models attached to one organization. They are read for that
   * organization only (`scopedWhere`), cached for a short while per
   * organization, and never merged into the platform map, so one tenant's row
   * can never be seen, resolved or priced for another.
   *
   * Model keys are globally unique, so an organization row can never shadow a
   * platform row.
   */
  private async orgRowsFor(
    organizationId?: string | null,
  ): Promise<ReadonlyMap<string, AgentChatRegistryRow>> {
    const orgId = organizationId?.trim();
    if (!orgId) {
      return EMPTY_ROWS;
    }

    const cached = this.orgCache.get(orgId);
    if (cached && Date.now() - cached.loadedAt < CACHE_TTL_MS) {
      return cached.rows;
    }

    const rows = await this.prisma.model.findMany({
      orderBy: { key: 'asc' },
      select: REGISTRY_ROW_SELECT,
      take: MAX_ORG_MODELS,
      where: scopedWhere(orgId, {
        category: ModelCategory.TEXT,
        OR: AGENT_CHAT_ROW_FILTER,
      }),
    });

    const next = new Map<string, AgentChatRegistryRow>();
    for (const row of rows) {
      next.set(row.key, toRegistryRow(row));
    }

    if (this.orgCache.size >= MAX_CACHED_ORGS) {
      const oldest = this.orgCache.keys().next().value;
      if (oldest !== undefined) {
        this.orgCache.delete(oldest);
      }
    }
    this.orgCache.set(orgId, { loadedAt: Date.now(), rows: next });
    return next;
  }

  /**
   * The text model attached to this organization under `key`, never a
   * platform row and never another organization's.
   */
  async findOrganizationModel(
    key: string,
    organizationId?: string | null,
  ): Promise<AgentChatRegistryRow | undefined> {
    return (await this.orgRowsFor(organizationId)).get(key.trim());
  }

  /**
   * The keys among `keys` that name a model which reads images and cannot
   * write. A saved default naming one is passed over, never run.
   */
  async findNonWritingModelKeys(
    keys: ReadonlyArray<string | null | undefined>,
  ): Promise<ReadonlySet<string>> {
    const wanted = keys.filter((key): key is string => Boolean(key));
    if (wanted.length === 0) {
      return new Set();
    }
    const rows = await crossOrgUnsafe(
      async () =>
        // tenant-scope-ignore: platform-wide model registry (organizationId null)
        await this.prisma.model.findMany({
          select: { key: true },
          where: {
            capabilities: { hasSome: [...NON_WRITING_MODEL_CAPABILITIES] },
            isDeleted: false,
            key: { in: wanted },
            organizationId: null,
          },
        }),
    );
    return new Set(rows.map((row) => row.key));
  }

  /** The row for a key as one organization sees it: its own, else the platform's. */
  private async rowFor(
    key: string,
    organizationId?: string | null,
  ): Promise<AgentChatRegistryRow | undefined> {
    return (
      this.byKey.get(key) ?? (await this.orgRowsFor(organizationId)).get(key)
    );
  }

  private async ensureFresh(): Promise<void> {
    if (Date.now() - this.loadedAt < CACHE_TTL_MS && this.byKey.size > 0) {
      return;
    }
    if (this.loadPromise) {
      await this.loadPromise;
      return;
    }
    this.loadPromise = this.refresh().finally(() => {
      this.loadPromise = null;
    });
    await this.loadPromise;
  }

  /**
   * Shared eligibility rule for dispatching or offering a registry row: it
   * must be active and not a terminal Retired row. Every caller that treats a
   * key as "usable" — the picker, the platform default, override resolution,
   * and trust checks — filters through this one predicate so they can never
   * drift apart.
   */
  private isSelectableRow(row: AgentChatRegistryRow): boolean {
    return row.isActive && row.lifecycle !== ModelLifecycle.RETIRED;
  }

  /**
   * Explicit picker rows: Recommended, Available, and Legacy. With an
   * organization, its own text models are listed beside the platform's.
   */
  async listSelectable(
    organizationId?: string | null,
  ): Promise<AgentChatRegistryRow[]> {
    await this.ensureFresh();
    const orgRows = await this.orgRowsFor(organizationId);
    return [...this.byKey.values(), ...orgRows.values()]
      .filter((row) => this.isSelectableRow(row))
      .sort((left, right) => {
        if (left.cost !== right.cost) {
          return left.cost - right.cost;
        }
        return left.label.localeCompare(right.label);
      });
  }

  /**
   * Platform default for cloud chat and other product text (drafts, prompt
   * enhancement, article generation). Prefers `isDefault` on an active,
   * non-Retired row (matching {@link listSelectable}'s eligibility; several
   * simultaneous `isDefault` rows break the tie deterministically — cheapest,
   * then key), then cheapest active
   * selectable row, then `fallbackKey` (a caller's own seed constant, e.g.
   * `DEFAULT_MINI_TEXT_MODEL`) only if nothing in the registry is usable.
   */
  async getDefaultModelKey(
    fallbackKey: string = DEFAULT_AGENT_CHAT_MODEL_KEY,
  ): Promise<string> {
    await this.ensureFresh();
    const selectable = [...this.byKey.values()].filter((row) =>
      this.isSelectableRow(row),
    );
    const marked = this.pickDeterministicDefault(
      selectable.filter((row) => row.isDefault),
    );
    if (marked) {
      return marked.key;
    }

    const recommended = selectable.filter(
      (row) => row.lifecycle === ModelLifecycle.RECOMMENDED,
    );
    const cheapest = this.pickDeterministicDefault(
      recommended.length > 0 ? recommended : selectable,
    );
    if (cheapest) {
      return cheapest.key;
    }

    if (this.byKey.size === 0) {
      this.logger.warn(
        'Agent chat model registry is empty; using seed default key',
        { ...this.context, fallback: fallbackKey },
      );
    } else {
      this.logger.warn(
        'No active, non-Retired agent-chat model in registry; using seed default key',
        { ...this.context, fallback: fallbackKey },
      );
    }
    return fallbackKey;
  }

  /** Deterministic tie-break — cheapest first, then key — for candidate rows. */
  private pickDeterministicDefault<
    T extends Pick<AgentChatRegistryRow, 'cost' | 'key'>,
  >(rows: T[]): T | undefined {
    if (rows.length === 0) {
      return undefined;
    }
    return [...rows].sort((left, right) => {
      if (left.cost !== right.cost) {
        return left.cost - right.cost;
      }
      return left.key.localeCompare(right.key);
    })[0];
  }

  /**
   * The key to run for a stored or requested key. Empty → platform default.
   * `fallbackKey` is forwarded to {@link getDefaultModelKey} for callers
   * outside agent chat (drafts, prompt enhancement, long product text) that
   * want their own seed constant instead of the agent-chat seed when the
   * registry itself is empty.
   *
   * A retired model has no successor and is never mapped to another one: an
   * explicit choice of one throws {@link RetiredModelException} until the user
   * picks a new model.
   */
  async resolveModelKey(
    key?: string | null,
    fallbackKey?: string,
    organizationId?: string | null,
  ): Promise<string> {
    await this.ensureFresh();
    const trimmed = key?.trim();
    if (!trimmed) {
      return this.getDefaultModelKey(fallbackKey);
    }

    await this.assertNotRetired(trimmed, organizationId);
    return trimmed;
  }

  private async assertNotRetired(
    key: string,
    organizationId?: string | null,
  ): Promise<void> {
    const row = await this.rowFor(key, organizationId);
    if (row?.lifecycle === ModelLifecycle.RETIRED) {
      throw new RetiredModelException(key, row.label);
    }
  }

  /**
   * Resolves an admin-configured agent-policy override, but never trusts one
   * the registry doesn't recognize. Unlike {@link resolveModelKey} (used for
   * request/response keys that may legitimately be a provider slug outside
   * the curated catalog), an override is meant to pin a specific catalog
   * model — the settings API validates it at save time (#5207), but a
   * pre-existing stored value can still go stale (a model removed from the
   * org's allowlist after it was saved). An override that does not resolve to
   * a known row falls back to the platform default rather than dispatching a
   * chat turn on an unknown key, with a warning so it is visible in ops
   * instead of failing silently at the provider. An override naming a retired
   * model is an explicit choice that can no longer run, so it throws
   * {@link RetiredModelException} instead of falling back.
   */
  async resolveOverrideModelKey(
    overrideKey?: string | null,
    organizationId?: string | null,
  ): Promise<string> {
    await this.ensureFresh();
    const trimmed = overrideKey?.trim();
    if (!trimmed) {
      return this.getDefaultModelKey();
    }

    await this.assertNotRetired(trimmed, organizationId);
    const row = await this.rowFor(trimmed, organizationId);
    if (row && this.isSelectableRow(row)) {
      return trimmed;
    }

    this.logger.warn(
      'Agent policy model override does not resolve to a known catalog model; falling back to the platform default',
      { ...this.context, overrideKey: trimmed },
    );
    return this.getDefaultModelKey();
  }

  /**
   * Credits for one LLM round on `key`. A key the registry does not know bills
   * at {@link getFallbackRoundCredits} — never below a catalogued model.
   */
  async getRoundCredits(
    key?: string | null,
    organizationId?: string | null,
  ): Promise<number> {
    await this.ensureFresh();
    const resolved = await this.resolveModelKey(key, undefined, organizationId);
    const row = await this.rowFor(resolved, organizationId);
    if (row) {
      return Math.max(0, Math.round(row.cost));
    }
    return this.getFallbackRoundCredits();
  }

  /**
   * Provider USD for a completed round priced from its token usage. Used when
   * the provider does not report a charge (native Anthropic/OpenAI). The
   * answering model's list price wins; an unmapped response model (dated
   * slug, provider-side alias) prices at the requested model; a model neither
   * the registry nor the catalogue knows prices at the most expensive curated
   * rate — an unknown key is far more likely a new frontier release than a
   * bargain.
   */
  async calculateRoundProviderCostUsd(
    input: AgentRoundPricingInput,
  ): Promise<number> {
    await this.ensureFresh();
    const responseModel = normalizeResponseModel(
      input.requestedModel,
      input.responseModel,
    );
    const pricing =
      (await this.resolvePricing(responseModel, input.organizationId)) ??
      (await this.resolvePricing(input.requestedModel, input.organizationId)) ??
      this.getFallbackPricing();
    return calculateAgentProviderCostUsd(pricing, input);
  }

  /** Exact fractional credits: provider USD × the agent-chat operator margin knob. */
  toRoundCredits(providerCostUsd: number): number {
    return calculateAgentExactCredits(
      providerCostUsd,
      getRuntimeAgentChatMarginMultiplier(),
    );
  }

  /**
   * "≈ credits per message" for every selectable model, from the average
   * message token footprint at the live agent-chat margin. Display only.
   */
  async getMessageCostEstimatesMap(
    organizationId?: string | null,
  ): Promise<Record<string, number>> {
    const selectable = await this.listSelectable(organizationId);
    const marginMultiplier = getRuntimeAgentChatMarginMultiplier();
    return Object.fromEntries(
      selectable.map((row) => {
        const pricing = row.isFree ? null : this.pricingForRow(row);
        return [
          row.key,
          pricing ? estimateAgentMessageCredits(pricing, marginMultiplier) : 0,
        ];
      }),
    );
  }

  private pricingForRow(
    row: AgentChatRegistryRow,
  ): AgentChatModelPricing | null {
    return row.pricing ?? getAgentChatModel(row.key)?.pricing ?? null;
  }

  private async resolvePricing(
    key?: string | null,
    organizationId?: string | null,
  ): Promise<AgentChatModelPricing | null> {
    if (!key?.trim()) {
      return null;
    }
    const trimmed = key.trim();
    const row = await this.rowFor(trimmed, organizationId);
    if (row) {
      return this.pricingForRow(row);
    }
    return getAgentChatModel(trimmed)?.pricing ?? null;
  }

  /** Highest curated prompt and completion rates, taken independently. */
  private getFallbackPricing(): AgentChatModelPricing {
    const curated = [...this.byKey.values()]
      .filter(
        (row) =>
          row.isActive &&
          row.lifecycle !== ModelLifecycle.RETIRED &&
          (!row.isDiscovered || row.reviewStatus === 'approved'),
      )
      .map((row) => this.pricingForRow(row))
      .filter((pricing): pricing is AgentChatModelPricing => pricing !== null);
    return {
      completionPerMillion: Math.max(
        0,
        ...curated.map((pricing) => pricing.completionPerMillion),
      ),
      promptPerMillion: Math.max(
        0,
        ...curated.map((pricing) => pricing.promptPerMillion),
      ),
    };
  }

  /**
   * Unknown-model round cost: the priciest curated registry row, floored at the
   * contract's {@link AGENT_FALLBACK_ROUND_CREDITS}. An unknown key is far more
   * likely a new frontier release than a bargain.
   */
  private getFallbackRoundCredits(): number {
    const curatedCosts = [...this.byKey.values()]
      .filter(
        (row) =>
          row.isActive &&
          row.lifecycle !== ModelLifecycle.RETIRED &&
          (!row.isDiscovered || row.reviewStatus === 'approved'),
      )
      .map((row) => Math.round(row.cost));
    return Math.max(AGENT_FALLBACK_ROUND_CREDITS, ...curatedCosts);
  }

  /** Maximum hold before a round. Dynamic routes reserve their paid fallback. */
  async getMaximumRoundCredits(
    key?: string | null,
    organizationId?: string | null,
  ): Promise<number> {
    await this.ensureFresh();
    const resolved = await this.resolveModelKey(key, undefined, organizationId);
    if (resolved === AGENT_CHAT_MODEL_KEYS.OPENROUTER_AUTO) {
      const autoRow = this.byKey.get(resolved);
      const candidates = [...this.byKey.values()].filter((row) =>
        this.isAutoEligible(row),
      );
      return Math.max(
        AGENT_FALLBACK_ROUND_CREDITS,
        Math.max(1, Math.round(autoRow?.cost ?? 0)),
        ...candidates.map((row) => Math.max(1, Math.round(row.cost))),
      );
    }
    if (resolved === AGENT_CHAT_MODEL_KEYS.OPENROUTER_FREE) {
      return this.getRoundCredits(AGENT_CHAT_MODEL_KEYS.DEEPSEEK_V4_1_FLASH);
    }
    return this.getRoundCredits(resolved, organizationId);
  }

  async getAutoAllowedModelKeys(): Promise<string[]> {
    return (await this.listAutoCandidates()).map((row) => row.key).sort();
  }

  /**
   * The rows behind `getAutoAllowedModelKeys()` (#4865).
   *
   * Tier mapping needs cost and `isReasoning`, not just keys, and it must read
   * the same eligibility filter the gateway's `allowed_models` list is built
   * from — otherwise Genfeed could dispatch a key the auto-router would never
   * have been allowed to pick.
   */
  async listAutoCandidates(): Promise<AgentChatRegistryRow[]> {
    await this.ensureFresh();
    return [...this.byKey.values()].filter((row) => this.isAutoEligible(row));
  }

  private isAutoEligible(row: AgentChatRegistryRow): boolean {
    return (
      row.key !== AGENT_CHAT_MODEL_KEYS.OPENROUTER_AUTO &&
      row.key !== AGENT_CHAT_MODEL_KEYS.OPENROUTER_FREE &&
      row.lifecycle === ModelLifecycle.RECOMMENDED &&
      row.isActive &&
      !row.isFree &&
      row.cost > 0 &&
      (!row.isDiscovered || row.reviewStatus === 'approved')
    );
  }

  async isTrustedSelectableKey(key: string): Promise<boolean> {
    await this.ensureFresh();
    const row = this.byKey.get(key.trim());
    return Boolean(row && this.isSelectableRow(row));
  }

  async getCheapestSelectableKey(): Promise<string> {
    const selectable = await this.listSelectable();
    return selectable[0]?.key ?? this.getDefaultModelKey();
  }
}
