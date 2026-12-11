import { ModelsService } from '@api/collections/models/services/models.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { LoggerService } from '@libs/logger/logger.service';
import { Injectable } from '@nestjs/common';
import {
  BEATAPI_MODELS_URL,
  parseBeatApiCatalog,
} from '@workers/crons/provider-catalog-watcher/beatapi-catalog.util';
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

const PROVIDER = 'beatapi';
const UNPRICED_REASON =
  'BeatAPI lists a price key, not a rate. The rate comes from its price list once an operator reviews the model.';

@Injectable()
export class CronBeatApiModelWatcherService {
  private readonly context = CronBeatApiModelWatcherService.name;

  constructor(
    private readonly logger: LoggerService,
    private readonly modelsService: ModelsService,
    private readonly modelDiscoveryService: ModelDiscoveryService,
    private readonly activityRecorder: ActivityRecorderService,
  ) {}

  /**
   * Daily BeatAPI scan. Reads the public model list (no key) and drafts each
   * video model the registry does not have as a pending provider variant:
   * inactive, unpriced, never public. A variant serves a model only after an
   * operator links it to one, so a draft changes nothing customers see.
   */
  async discoverModels(): Promise<IModelDiscoveryRunSummary> {
    const summary = createModelDiscoveryRunSummary(PROVIDER);
    const payload = await fetchProviderJson(BEATAPI_MODELS_URL);
    if (payload === null) {
      summary.errors++;
      summary.report.unreadable.push({
        code: 'catalog_unreadable',
        modelKey: `provider:${PROVIDER}`,
        reason:
          'The BeatAPI model list could not be read; nothing was drafted.',
      });
      return this.finish(summary);
    }

    const entries = parseBeatApiCatalog(payload);
    summary.totalPolled = entries.length;
    try {
      const known = await loadKnownProviderModels(this.modelsService, PROVIDER);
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
          owner: PROVIDER,
          pricingSourceUrl: null,
          provider: PROVIDER,
          providerUrl: entry.sourceUrl,
          unpricedReason: UNPRICED_REASON,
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
        code: 'beatapi_sync_failed',
        modelKey: `provider:${PROVIDER}`,
        reason: 'The BeatAPI scan failed before it finished.',
      });
      this.logger.error(`${this.context} failed`, {
        reason: error instanceof Error ? error.name : 'unknown',
      });
    }
    return this.finish(summary);
  }

  private async markProviderVariant(draftId: string): Promise<void> {
    await this.modelsService.patch(draftId, { isProviderVariant: true });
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
