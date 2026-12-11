import { ModelsService } from '@api/collections/models/services/models.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { ModelProvider } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Injectable } from '@nestjs/common';
import {
  OPENROUTER_MODELS_URL,
  type OpenRouterCatalogEntry,
  parseOpenRouterCatalog,
} from '@workers/crons/provider-catalog-watcher/openrouter-catalog.util';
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

const UNPRICED_REASON =
  'OpenRouter prices text per token. The per-million rates are stored on the draft; billing starts only once an operator approves a reviewed text contract for it.';

@Injectable()
export class CronOpenRouterModelWatcherService {
  private readonly context = CronOpenRouterModelWatcherService.name;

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
   */
  async discoverModels(): Promise<IModelDiscoveryRunSummary> {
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
      return this.finish(summary);
    }

    const entries = parseOpenRouterCatalog(payload, summary.timestamp);
    summary.totalPolled = entries.length;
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
          unpricedReason: UNPRICED_REASON,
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
          unpricedReason: UNPRICED_REASON,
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
    return this.finish(summary);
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

  private async finish(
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
}
