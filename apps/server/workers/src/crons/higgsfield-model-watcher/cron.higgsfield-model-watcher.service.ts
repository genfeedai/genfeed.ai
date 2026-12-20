import { ModelsService } from '@api/collections/models/services/models.service';
import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { createConcurrencyLimit } from '@api/shared/utils/create-concurrency-limit.util';
import {
  ModelCategory,
  ModelLifecycle,
  ModelProvider,
} from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { CallerUtil } from '@libs/utils/caller/caller.util';
import { Injectable } from '@nestjs/common';
import { HiggsfieldDocsCatalogClient } from '@workers/crons/higgsfield-model-watcher/higgsfield-docs-catalog.client';
import {
  HIGGSFIELD_CATALOG_URL,
  type HiggsfieldCatalogEntry,
} from '@workers/crons/higgsfield-model-watcher/higgsfield-docs-catalog.util';
import type {
  IHiggsfieldEstimateTarget,
  IHiggsfieldRegistryRow,
  IModelDiscoveryRunSummary,
} from '@workers/interfaces/model-discovery.interface';
import { HiggsfieldEstimateCredentialsError } from '@workers/services/higgsfield-estimate.client';
import { HiggsfieldEstimateSyncService } from '@workers/services/higgsfield-estimate-sync.service';
import { ModelDiscoveryService } from '@workers/services/model-discovery.service';
import { dispatchModelScanCard } from '@workers/services/model-pricing-alerts.util';
import {
  createModelDiscoveryRunSummary,
  finalizeModelScanReport,
} from '@workers/services/model-scan-report.util';

/**
 * The docs catalog lists 84 entries. A read far below that means the docs
 * were unreachable or restructured, so no row may be called removed from it.
 */
export const HIGGSFIELD_MIN_PLAUSIBLE_CATALOG_SIZE = 40;

/** Sync failure code of a row the docs catalog no longer lists. Reported once. */
export const NOT_IN_CATALOG_CODE = 'removed_by_provider:not_in_docs_catalog';

/**
 * Endpoint the docs say still answers but is hidden from discovery
 * ("higgsfiled" is a typo in the provider's earlier docs).
 */
const LEGACY_ENDPOINT_PATTERN = /^higgsfiled\//;

const UNPRICED_REASON =
  'Higgsfield publishes no per-endpoint list price in its docs. The price comes from its estimate endpoint and waits for review once it has been sampled.';

/** Endpoints estimated at the same time; each takes one request at a time. */
const ESTIMATE_CONCURRENCY = 4;

@Injectable()
export class CronHiggsfieldModelWatcherService {
  private readonly constructorName: string = String(this.constructor.name);

  constructor(
    private readonly logger: LoggerService,
    private readonly modelsService: ModelsService,
    private readonly modelDiscoveryService: ModelDiscoveryService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly catalogClient: HiggsfieldDocsCatalogClient,
    private readonly estimateSync: HiggsfieldEstimateSyncService,
  ) {}

  /**
   * Weekly Higgsfield catalog scan. Drafts every endpoint the public docs list
   * that the registry does not have (inactive, review pending), stores rates
   * for review for models that never had an approved price, and reports
   * registry rows the docs no longer list. It never activates a row, approves a
   * price or retires a row: an operator does that from the report.
   */
  async discoverModels(): Promise<IModelDiscoveryRunSummary> {
    const summary = await this.scanCatalog();
    await this.sendScanCard(summary);
    return summary;
  }

  private async scanCatalog(): Promise<IModelDiscoveryRunSummary> {
    const url = `${this.constructorName} ${CallerUtil.getCallerName()}`;
    this.logger.log(`${url} started`);

    const summary = createModelDiscoveryRunSummary('higgsfield');

    try {
      const snapshot = await this.catalogClient.fetchCatalog();
      summary.totalPolled = snapshot.entries.length;

      if (snapshot.entries.length < HIGGSFIELD_MIN_PLAUSIBLE_CATALOG_SIZE) {
        summary.errors++;
        summary.report.unreadable.push({
          code: 'catalog_unreadable',
          modelKey: 'provider:higgsfield',
          reason: `The Higgsfield docs catalog returned ${snapshot.entries.length} endpoints (${snapshot.failedUrls.length} pages failed); nothing was drafted or reported as removed.`,
        });
        finalizeModelScanReport(summary);
        return summary;
      }

      const registryRows = await this.loadRegistryRows();
      const known = new Set<string>();
      for (const row of registryRows) {
        known.add(row.endpoint);
        known.add(row.key);
      }

      const unpriced = this.findUnpricedRows(registryRows, snapshot.entries);
      for (const entry of snapshot.entries) {
        if (known.has(entry.endpoint)) continue;
        const draft = await this.draftEntry(entry, summary, url);
        if (draft) unpriced.push(draft);
      }
      await this.sampleRates(unpriced, summary, url);

      // A partial read cannot prove a row was removed.
      if (snapshot.failedUrls.length === 0) {
        await this.reportRemovedRows(registryRows, snapshot.entries, summary);
      }

      finalizeModelScanReport(summary);
      this.logger.log(`${url} completed`, {
        draftsCreated: summary.draftsCreated,
        errors: summary.errors,
        totalPolled: summary.totalPolled,
      });
      return summary;
    } catch (error: unknown) {
      summary.errors++;
      summary.report.unreadable.push({
        code: 'higgsfield_sync_failed',
        modelKey: 'provider:higgsfield',
        reason: 'The Higgsfield catalog scan failed before it finished.',
      });
      finalizeModelScanReport(summary);
      this.logger.error(`${url} failed`, {
        reason: error instanceof Error ? error.name : 'unknown',
      });
      return summary;
    }
  }

  private async loadRegistryRows(): Promise<IHiggsfieldRegistryRow[]> {
    const rows = await this.modelsService.prisma.model.findMany({
      select: {
        endpoint: true,
        id: true,
        isActive: true,
        key: true,
        lifecycle: true,
        providerSyncFailureCode: true,
        reviewedProviderContractVersion: true,
      },
      where: {
        isDeleted: false,
        organizationId: null,
        provider: ModelProvider.HIGGSFIELD,
      },
    });
    return rows.filter((row) => row.lifecycle !== ModelLifecycle.RETIRED);
  }

  private async draftEntry(
    entry: HiggsfieldCatalogEntry,
    summary: IModelDiscoveryRunSummary,
    url: string,
  ): Promise<IHiggsfieldEstimateTarget | null> {
    summary.newModelsFound++;
    try {
      const draft = await this.modelDiscoveryService.createDraftModel({
        category: entry.category,
        description: `Higgsfield ${entry.label}. Discovered from the Higgsfield docs catalog; pending manual review.`,
        endpoint: entry.endpoint,
        label: entry.label,
        name: entry.endpoint.split('/').slice(1).join('/') || entry.endpoint,
        owner: entry.endpoint.split('/')[0] ?? 'higgsfield',
        pricingSourceUrl: null,
        provider: ModelProvider.HIGGSFIELD,
        providerUrl: entry.sourceUrl,
        unpricedReason: UNPRICED_REASON,
        versionId: null,
      });
      if (!draft) return null;
      summary.draftsCreated++;
      summary.report.newDrafts.push({
        billingUnit: null,
        category: entry.category,
        modelKey: draft.key,
        providerCostUsd: null,
        sourceUrl: entry.sourceUrl,
        unpricedReason: UNPRICED_REASON,
      });
      return this.estimateTarget(draft.id, entry);
    } catch (error: unknown) {
      summary.errors++;
      this.logger.error(`${url} failed to draft ${entry.endpoint}`, {
        reason: error instanceof Error ? error.name : 'unknown',
      });
      return null;
    }
  }

  private estimateTarget(
    modelId: string,
    entry: HiggsfieldCatalogEntry,
  ): IHiggsfieldEstimateTarget {
    return {
      endpoint: entry.endpoint,
      inputSchema: entry.inputSchema,
      isVideo:
        entry.category === ModelCategory.VIDEO ||
        entry.category === ModelCategory.VIDEO_EDIT,
      modelId,
      sourceUrl: entry.sourceUrl,
    };
  }

  /** Listed rows that are off and never had an approved price. */
  private findUnpricedRows(
    rows: readonly IHiggsfieldRegistryRow[],
    entries: readonly HiggsfieldCatalogEntry[],
  ): IHiggsfieldEstimateTarget[] {
    const byEndpoint = new Map(entries.map((entry) => [entry.endpoint, entry]));
    return rows.flatMap((row) => {
      const entry = byEndpoint.get(row.endpoint);
      return entry && !row.isActive && !row.reviewedProviderContractVersion
        ? [this.estimateTarget(row.id, entry)]
        : [];
    });
  }

  /**
   * Store rates for review from the provider's estimates. One endpoint that
   * cannot be priced leaves the rest alone; a refused key stops the step.
   */
  private async sampleRates(
    targets: readonly IHiggsfieldEstimateTarget[],
    summary: IModelDiscoveryRunSummary,
    url: string,
  ): Promise<void> {
    if (targets.length === 0) return;
    if (!this.estimateSync.isAvailable()) {
      this.logger.warn(`${url} has no platform key; no rates were sampled`);
      return;
    }
    const drafts = new Map(
      summary.report.newDrafts.map((draft) => [draft.sourceUrl, draft]),
    );
    const limit = createConcurrencyLimit(ESTIMATE_CONCURRENCY);
    let isKeyRefused = false;
    await Promise.all(
      targets.map((target) =>
        limit(async () => {
          if (isKeyRefused) return;
          try {
            const result = await this.estimateSync.sync(
              target,
              summary.timestamp,
            );
            const draft = drafts.get(target.sourceUrl);
            if (result.status === 'unpriced') {
              if (draft) draft.unpricedReason = result.reason;
              return;
            }
            summary.providerContractsSynchronized =
              (summary.providerContractsSynchronized ?? 0) + 1;
            if (!draft) return;
            draft.billingUnit = result.billingUnit;
            draft.providerCostUsd = result.providerCostUsd;
            draft.unpricedReason = null;
          } catch (error: unknown) {
            if (error instanceof HiggsfieldEstimateCredentialsError) {
              isKeyRefused = true;
              return;
            }
            summary.errors++;
            this.logger.error(`${url} failed to price ${target.endpoint}`, {
              reason: error instanceof Error ? error.name : 'unknown',
            });
          }
        }),
      ),
    );
    if (!isKeyRefused) return;
    summary.errors++;
    summary.report.unreadable.push({
      code: 'estimate_key_refused',
      modelKey: 'provider:higgsfield',
      reason:
        'The estimate endpoint refused the platform key, so the remaining models were not priced.',
    });
  }

  /**
   * Registry rows the docs catalog no longer lists. Inactive rows and the
   * legacy endpoint spelling stay quiet, and each row is reported once.
   */
  private async reportRemovedRows(
    rows: readonly IHiggsfieldRegistryRow[],
    entries: readonly HiggsfieldCatalogEntry[],
    summary: IModelDiscoveryRunSummary,
  ): Promise<void> {
    const listed = new Set(entries.map((entry) => entry.endpoint));
    for (const row of rows) {
      const endpoint = row.endpoint || row.key;
      if (listed.has(endpoint) || listed.has(row.key)) continue;
      if (!row.isActive || LEGACY_ENDPOINT_PATTERN.test(endpoint)) continue;
      if (row.providerSyncFailureCode === NOT_IN_CATALOG_CODE) continue;

      await this.modelsService.prisma.model.updateMany({
        data: {
          providerSyncFailedAt: summary.timestamp,
          providerSyncFailureCode: NOT_IN_CATALOG_CODE,
          providerSyncStatus: 'failed',
        },
        where: {
          id: row.id,
          isDeleted: false,
          organizationId: null,
          provider: ModelProvider.HIGGSFIELD,
        },
      });
      summary.report.removedByProvider.push({
        modelKey: row.key,
        reason: `Not listed in the Higgsfield docs catalog on ${summary.timestamp.toISOString().slice(0, 10)}. The docs do not say it was removed; a call with a key shows whether the endpoint still answers.`,
        sourceUrl: HIGGSFIELD_CATALOG_URL,
      });
    }
  }

  /**
   * Post the run's one Discord card. Sends nothing when the run found nothing,
   * and swallows errors: an alert failure must never fail the watcher.
   */
  private async sendScanCard(
    summary: IModelDiscoveryRunSummary,
  ): Promise<void> {
    try {
      await dispatchModelScanCard(this.activityRecorder, summary.report);
    } catch (error: unknown) {
      this.logger.error(`${this.constructorName} scan card failed`, { error });
    }
  }
}
