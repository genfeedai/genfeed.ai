import {
  approvedOpenRouterTokenRates,
  buildOpenRouterTokenRatePricing,
  describeOpenRouterTokenRateChanges,
  isOpenRouterTokenRateVersion,
  OPENROUTER_TOKEN_RATE_FAMILY,
  type OpenRouterTokenRates,
  openRouterProviderRates,
  openRouterTokenRateVersion,
} from '@api/collections/models/utils/openrouter-token-rate.util';
import type { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import {
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
} from '@genfeedai/contracts';
import { PLATFORM_SETTING_KEY } from '@genfeedai/contracts/constants';
import {
  hashReviewedProviderRates,
  resolveAgentChatMarginMultiplier,
} from '@genfeedai/pricing';
import { type Model, type Prisma, toPrismaJson } from '@genfeedai/prisma';
import type { IModelDiscoveryRunSummary } from '@workers/interfaces/model-discovery.interface';
import { recordObservedPriceChange } from '@workers/services/model-price-observation.util';
import {
  assessRateChangeUrgency,
  rateReviewData,
} from '@workers/services/provider-rate-sync.util';

/** The same code the other watchers record for a model their provider delisted. */
const DELISTED_CODE = 'delisted_by_provider';

const KNOWN_ROW_SELECT = {
  endpoint: true,
  id: true,
  inputCostPerMillionTokens: true,
  isActive: true,
  key: true,
  lifecycle: true,
  outputCostPerMillionTokens: true,
  pendingProviderContractVersion: true,
  pricingType: true,
  providerSyncFailureCode: true,
  providerSyncStatus: true,
} satisfies Prisma.ModelSelect;

type KnownRow = Pick<Model, keyof typeof KNOWN_ROW_SELECT>;

interface PriceCheckContext {
  agentMargin: number;
  now: Date;
  prisma: PrismaService;
  summary: IModelDiscoveryRunSummary;
}

const sourceUrlOf = (listingId: string): string =>
  `https://openrouter.ai/${listingId}`;

/** A row the catalogue no longer lists: flagged for an operator, never retired. */
async function flagDelisted(
  { now, prisma, summary }: PriceCheckContext,
  row: KnownRow,
): Promise<void> {
  if (row.providerSyncFailureCode === DELISTED_CODE) return;
  // tenant-scope-ignore: platform catalog row matched by the id just read in this scan
  await prisma.model.update({
    data: {
      providerSyncFailedAt: now,
      providerSyncFailureCode: DELISTED_CODE,
      providerSyncStatus: 'delisted',
    },
    where: { id: row.id },
  });
  // An inactive row is offered to nobody, so it is not worth a card.
  if (!row.isActive) return;
  summary.report.delisted.push({
    modelKey: row.key,
    reason: 'OpenRouter no longer lists this model',
    sourceUrl: sourceUrlOf(row.endpoint ?? row.key),
  });
}

async function clearDelisted(
  { prisma }: PriceCheckContext,
  row: KnownRow,
): Promise<void> {
  if (row.providerSyncFailureCode !== DELISTED_CODE) return;
  // tenant-scope-ignore: platform catalog row matched by the id just read in this scan
  await prisma.model.update({
    data: {
      providerSyncFailedAt: null,
      providerSyncFailureCode: null,
      providerSyncStatus: row.pendingProviderContractVersion
        ? 'review_required'
        : 'fresh',
    },
    where: { id: row.id },
  });
}

// Only change review state while the approved and pending rates still match the scan.
function comparedRateState(row: KnownRow) {
  return {
    id: row.id,
    pendingProviderContractVersion: row.pendingProviderContractVersion,
    inputCostPerMillionTokens: row.inputCostPerMillionTokens,
    outputCostPerMillionTokens: row.outputCostPerMillionTokens,
    lifecycle: row.lifecycle,
  };
}

/** The listed price is the approved one again: nothing is left to approve. */
async function dropPendingRate(
  { now, prisma }: PriceCheckContext,
  row: KnownRow,
): Promise<void> {
  if (!isOpenRouterTokenRateVersion(row.pendingProviderContractVersion)) return;
  await prisma.model.updateMany({
    data: {
      pendingProviderContractVersion: null,
      providerPricingSyncedAt: now,
      providerSyncStatus: 'fresh',
    },
    where: {
      ...comparedRateState(row),
      organizationId: null,
      isDeleted: false,
    },
  });
}

/**
 * Store a listed price that differs from the approved columns as a pending
 * candidate. The columns are never written here: an operator approves.
 */
async function reconcileTokenRate(
  context: PriceCheckContext,
  row: KnownRow,
  listingId: string,
  listed: OpenRouterTokenRates,
): Promise<void> {
  const approved = approvedOpenRouterTokenRates(row);
  if (!approved) return;
  // A missing or request-dependent price says nothing about that side.
  if (listed.inputUsdPerMillion === null && listed.outputUsdPerMillion === null)
    return;
  const observed: OpenRouterTokenRates = {
    inputUsdPerMillion:
      listed.inputUsdPerMillion ?? approved.inputUsdPerMillion,
    outputUsdPerMillion:
      listed.outputUsdPerMillion ?? approved.outputUsdPerMillion,
  };
  const changes = describeOpenRouterTokenRateChanges(approved, observed);
  if (!changes.length) return dropPendingRate(context, row);
  const version = openRouterTokenRateVersion(observed);
  if (row.pendingProviderContractVersion === version) return;

  const { now, prisma, summary } = context;
  const endpoint = row.endpoint ?? row.key;
  const sourceUrl = sourceUrlOf(listingId);
  const observedRates = openRouterProviderRates(observed);
  const staged = await prisma.$transaction(async (transaction) => {
    const result = await transaction.model.updateMany({
      data: rateReviewData(version, now),
      where: {
        ...comparedRateState(row),
        organizationId: null,
        isDeleted: false,
      },
    });
    if (result.count !== 1) return false;
    await transaction.modelProviderContract.upsert({
      create: {
        currency: 'USD',
        endpoint,
        inputSchema: {},
        lastSeenAt: now,
        mappingStatus: 'supported',
        modelId: row.id,
        openapi: {},
        outputSchema: {},
        pricing: toPrismaJson(
          buildOpenRouterTokenRatePricing(observed, sourceUrl, now),
        ),
        provider: ModelProvider.OPENROUTER,
        reviewStatus: 'pending',
        schemaFamily: OPENROUTER_TOKEN_RATE_FAMILY,
        version,
      },
      // A price seen before and listed again needs a fresh decision.
      update: { lastSeenAt: now, reviewStatus: 'pending' },
      where: {
        provider_endpoint_version: {
          endpoint,
          provider: ModelProvider.OPENROUTER,
          version,
        },
      },
    });
    await recordObservedPriceChange(transaction, {
      contractVersion: version,
      endpoint,
      modelId: row.id,
      observedAt: now,
      observedRates,
      provider: ModelProvider.OPENROUTER,
      reviewedRates: openRouterProviderRates(approved),
      sourceUrl,
    });
    return true;
  });
  if (!staged) return;
  summary.providerContractsDrifted =
    (summary.providerContractsDrifted ?? 0) + 1;
  summary.report.priceChanges.push({
    ...assessRateChangeUrgency(changes, context.agentMargin),
    changes,
    modelKey: row.key,
    pendingRateHash: hashReviewedProviderRates(observedRates),
    sourceUrl,
  });
}

/**
 * Check every known, non-retired OpenRouter text row against the catalogue:
 * agent chat falls back to these token rates when a response states no cost.
 * Pass only a catalogue that was read and lists something.
 */
export async function checkKnownOpenRouterPrices(
  prisma: PrismaService,
  listings: ReadonlyMap<string, OpenRouterTokenRates>,
  summary: IModelDiscoveryRunSummary,
): Promise<void> {
  const setting = await prisma.platformSetting.findFirst({
    where: { key: PLATFORM_SETTING_KEY, isDeleted: false },
    select: { marginMultiplierAgentChat: true },
  });
  const context = {
    now: summary.timestamp,
    prisma,
    summary,
    agentMargin: resolveAgentChatMarginMultiplier(
      setting?.marginMultiplierAgentChat,
    ),
  };
  const rows: KnownRow[] = await prisma.model.findMany({
    select: KNOWN_ROW_SELECT,
    where: {
      category: ModelCategory.TEXT,
      isDeleted: false,
      organizationId: null,
      provider: ModelProvider.OPENROUTER,
    },
  });
  for (const row of rows) {
    if (row.lifecycle === ModelLifecycle.RETIRED) continue;
    const listingId = [row.endpoint, row.key].find(
      (id): id is string => typeof id === 'string' && listings.has(id),
    );
    const listed = listingId ? listings.get(listingId) : undefined;
    if (!listingId || !listed) {
      await flagDelisted(context, row);
      continue;
    }
    await clearDelisted(context, row);
    await reconcileTokenRate(context, row, listingId, listed);
  }
}
