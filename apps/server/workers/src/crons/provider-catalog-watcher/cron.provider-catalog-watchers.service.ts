import { ModelsService } from '@api/collections/models/services/models.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ModelProvider } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Injectable } from '@nestjs/common';
import {
  BEATAPI_MODELS_URL,
  parseBeatApiCatalog,
} from '@workers/crons/provider-catalog-watcher/beatapi-catalog.util';
import {
  OPENROUTER_MODELS_URL,
  type OpenRouterCatalogEntry,
  parseOpenRouterCatalog,
  parseOpenRouterListings,
} from '@workers/crons/provider-catalog-watcher/openrouter-catalog.util';
import { checkKnownOpenRouterPrices } from '@workers/crons/provider-catalog-watcher/openrouter-price-check.util';
import {
  draftNewCatalogEntries,
  fetchProviderJson,
  loadKnownProviderModels,
} from '@workers/crons/provider-catalog-watcher/provider-catalog-scan';
import type { IModelDiscoveryRunSummary } from '@workers/interfaces/model-discovery.interface';
import { ModelDiscoveryService } from '@workers/services/model-discovery.service';
import { dispatchModelScanCard } from '@workers/services/model-pricing-alerts.util';
import {
  createModelDiscoveryRunSummary,
  finalizeModelScanReport,
} from '@workers/services/model-scan-report.util';

const BEATAPI = 'beatapi';
const BEATAPI_UNPRICED_REASON =
  'BeatAPI lists a price key, not a rate. The rate comes from its price list once an operator reviews the model.';
const OPENROUTER_UNPRICED_REASON =
  'OpenRouter prices text per token. The per-million rates are stored on the draft; billing starts only once an operator approves a reviewed text contract for it.';

/**
 * Daily scans of two providers' public model lists (neither needs a key).
 * Each drafts the models the registry lacks as inactive, review-pending rows
 * and posts the scan card. The OpenRouter scan also checks the rows the registry
 * already has, leaving any new price pending. Neither scan activates, prices or
 * publishes a row.
 */
@Injectable()
export class CronProviderCatalogWatchersService {
  private readonly context = CronProviderCatalogWatchersService.name;

  constructor(
    private readonly logger: LoggerService,
    private readonly modelsService: ModelsService,
    private readonly modelDiscoveryService: ModelDiscoveryService,
    private readonly activityRecorder: ActivityRecorderService,
  ) {}

  /**
   * Daily OpenRouter scan. Reads the public model list (no key) and drafts each
   * text model listed in the last 30 days that the registry does not have:
   * inactive, review pending, token rates stored for the operator. It never
   * activates or prices a row; approval still needs a reviewed text contract.
   * Known rows are checked against the same list first.
   */
  async discoverOpenRouterModels(): Promise<IModelDiscoveryRunSummary> {
    const summary = createModelDiscoveryRunSummary('openrouter');
    const payload = await fetchProviderJson(OPENROUTER_MODELS_URL);
    if (payload === null) {
      summary.errors++;
      summary.report.unreadable.push({
        code: 'catalog_unreadable',
        modelKey: 'provider:openrouter',
        reason:
          'The OpenRouter model list could not be read; nothing was drafted.',
      });
      return this.finishScan(summary);
    }

    const entries = parseOpenRouterCatalog(payload, summary.timestamp);
    summary.totalPolled = entries.length;
    await this.checkKnownPrices(payload, summary);
    try {
      const known = await loadKnownProviderModels(
        this.modelsService,
        ModelProvider.OPENROUTER,
      );
      const outcome = await draftNewCatalogEntries(
        this.modelDiscoveryService,
        entries,
        known,
        (entry) => ({
          category: entry.category,
          description: entry.description,
          endpoint: entry.endpoint,
          label: entry.label,
          name: entry.endpoint.split('/').slice(1).join('/') || entry.endpoint,
          owner: entry.endpoint.split('/')[0] ?? 'openrouter',
          pricingSourceUrl: entry.sourceUrl,
          provider: ModelProvider.OPENROUTER,
          providerUrl: entry.sourceUrl,
          unpricedReason: OPENROUTER_UNPRICED_REASON,
          versionId: null,
        }),
        (entry, draftId) => this.storeTokenRates(entry, draftId),
      );
      summary.newModelsFound = outcome.drafted.length + outcome.failed.length;
      summary.draftsCreated = outcome.drafted.length;
      summary.errors += outcome.failed.length;
      for (const draft of outcome.drafted) {
        summary.report.newDrafts.push({
          billingUnit: null,
          category: draft.category,
          modelKey: draft.modelKey,
          providerCostUsd: null,
          sourceUrl: `https://openrouter.ai/${draft.modelKey}`,
          unpricedReason: OPENROUTER_UNPRICED_REASON,
        });
      }
      if (outcome.deferred > 0)
        this.logger.log(
          `${this.context} ${outcome.deferred} more new models wait for the next run`,
        );
    } catch (error: unknown) {
      summary.errors++;
      summary.report.unreadable.push({
        code: 'openrouter_sync_failed',
        modelKey: 'provider:openrouter',
        reason: 'The OpenRouter scan failed before it finished.',
      });
      this.logger.error(`${this.context} failed`, {
        reason: error instanceof Error ? error.name : 'unknown',
      });
    }
    return this.finishScan(summary);
  }

  /** An unreadable or empty catalogue says nothing about a known row. */
  private async checkKnownPrices(
    payload: unknown,
    summary: IModelDiscoveryRunSummary,
  ): Promise<void> {
    const listings = parseOpenRouterListings(payload);
    if (listings.size === 0) return;
    try {
      await checkKnownOpenRouterPrices(
        this.modelsService.prisma,
        listings,
        summary,
      );
    } catch (error: unknown) {
      summary.errors++;
      summary.report.unreadable.push({
        code: 'openrouter_price_check_failed',
        modelKey: 'provider:openrouter',
        reason:
          'The OpenRouter price check failed before it finished; approved rates keep charging.',
      });
      this.logger.error(`${this.context} price check failed`, {
        reason: error instanceof Error ? error.name : 'unknown',
      });
    }
  }

  private async storeTokenRates(
    entry: OpenRouterCatalogEntry,
    draftId: string,
  ): Promise<void> {
    await this.modelsService.patch(draftId, {
      ...(entry.inputUsdPerMillion !== null
        ? { inputCostPerMillionTokens: entry.inputUsdPerMillion }
        : {}),
      ...(entry.outputUsdPerMillion !== null
        ? { outputCostPerMillionTokens: entry.outputUsdPerMillion }
        : {}),
    });
  }

  private async finishScan(
    summary: IModelDiscoveryRunSummary,
  ): Promise<IModelDiscoveryRunSummary> {
    finalizeModelScanReport(summary);
    try {
      await dispatchModelScanCard(this.activityRecorder, summary.report);
    } catch (error: unknown) {
      this.logger.error(`${this.context} scan card failed`, { error });
    }
    return summary;
  }

  /**
   * Daily BeatAPI scan. Reads the public model list (no key) and drafts each
   * video model the registry does not have as a pending provider variant:
   * inactive, unpriced, never public. A variant serves a model only after an
   * operator links it to one, so a draft changes nothing customers see.
   */
  async discoverBeatApiModels(): Promise<IModelDiscoveryRunSummary> {
    const summary = createModelDiscoveryRunSummary(BEATAPI);
    const payload = await fetchProviderJson(BEATAPI_MODELS_URL);
    if (payload === null) {
      summary.errors++;
      summary.report.unreadable.push({
        code: 'catalog_unreadable',
        modelKey: `provider:${BEATAPI}`,
        reason:
          'The BeatAPI model list could not be read; nothing was drafted.',
      });
      return this.finishScan(summary);
    }

    const entries = parseBeatApiCatalog(payload);
    summary.totalPolled = entries.length;
    try {
      const known = await loadKnownProviderModels(this.modelsService, BEATAPI);
      const outcome = await draftNewCatalogEntries(
        this.modelDiscoveryService,
        entries,
        known,
        (entry) => ({
          category: entry.category,
          description: `${entry.label} on BeatAPI. Discovered from the BeatAPI model list; pending manual review.`,
          endpoint: entry.endpoint,
          label: `${entry.label} · BeatAPI`,
          name: entry.endpoint,
          owner: BEATAPI,
          pricingSourceUrl: null,
          provider: BEATAPI,
          providerUrl: entry.sourceUrl,
          unpricedReason: BEATAPI_UNPRICED_REASON,
          versionId: null,
        }),
        (_entry, draftId) => this.markProviderVariant(draftId),
      );
      summary.newModelsFound = outcome.drafted.length + outcome.failed.length;
      summary.draftsCreated = outcome.drafted.length;
      summary.errors += outcome.failed.length;
      for (const draft of outcome.drafted) {
        summary.report.newDrafts.push({
          billingUnit: null,
          category: draft.category,
          modelKey: draft.modelKey,
          providerCostUsd: null,
          sourceUrl: BEATAPI_MODELS_URL,
          unpricedReason: BEATAPI_UNPRICED_REASON,
        });
      }
      if (outcome.deferred > 0)
        this.logger.log(
          `${this.context} ${outcome.deferred} more new models wait for the next run`,
        );
    } catch (error: unknown) {
      summary.errors++;
      summary.report.unreadable.push({
        code: 'beatapi_sync_failed',
        modelKey: `provider:${BEATAPI}`,
        reason: 'The BeatAPI scan failed before it finished.',
      });
      this.logger.error(`${this.context} failed`, {
        reason: error instanceof Error ? error.name : 'unknown',
      });
    }
    return this.finishScan(summary);
  }

  private async markProviderVariant(draftId: string): Promise<void> {
    await this.modelsService.patch(draftId, { isProviderVariant: true });
  }
}
