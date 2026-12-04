import { hiddenExecutionRef } from '@api/authorization/brand-access/hidden-execution-chain.util';
import { workflowActorDenialReason } from '@api/authorization/brand-access/workflow-actor.util';
import { AUTOMATION_WORKFLOW_IDS } from '@api/collections/workflows/services/automation-workflow-definitions';
import { resolveOptionalProvider } from '@api/helpers/utils/module-ref/resolve-optional-provider.util';
import { scopedWhere } from '@api/index';
import { CacheService } from '@api/services/cache/cache.service';
import type { WinnerPromotionCandidate } from '@api/services/harness/harness-winner-promotion.service';
import { HarnessWinnerPromotionService } from '@api/services/harness/harness-winner-promotion.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import type { ExecutionContext } from '@genfeedai/workflows/engine';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';

/** Daily-cadence dedupe window — generous enough to absorb a slow sweep. */
const WINNER_PROMOTION_LOCK_SECONDS = 21_600;
const MAX_BRANDS_PER_SWEEP = 25;
const WINNERS_PER_BRAND = 5;

type WinnerPromotionAction = typeof AUTOMATION_WORKFLOW_IDS.HARNESS_WINNERS;

export interface WinnerPromotionWorkflowResult {
  action: WinnerPromotionAction;
  brandsDenied: number;
  brandsEligible: number;
  brandsFailed: number;
  brandsPromoted: number;
  organizationId: string;
  promoted: number;
  reason?: string;
  status: 'completed' | 'skipped';
}

/**
 * Org-scoped workflow actions that discover connected brands and promote each
 * ranked winner through an explicit child workflow into the harness
 * performance-winners context base (#3018).
 */
@Traced()
@Injectable()
export class WinnerPromotionWorkflowService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cacheService: CacheService,
    @Optional()
    private readonly harnessWinnerPromotionService?: HarnessWinnerPromotionService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly logger?: LoggerService,
  ) {}

  async beginOrganizationWinnerPromotion(
    organizationId: string,
  ): Promise<Record<string, unknown>> {
    const lockKey = this.lockKey(organizationId);
    const acquired = await this.cacheService.acquireLock(
      lockKey,
      WINNER_PROMOTION_LOCK_SECONDS,
    );
    return { acquired, lockKey, organizationId };
  }

  async discoverEligibleWinnerBrands(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    if (this.readRecord(input.state).acquired !== true)
      return { baseInput: { organizationId }, items: [] };
    if (!this.resolveHarnessWinnerPromotionService()) {
      return {
        baseInput: { organizationId },
        items: [],
        reason: 'harness_winner_promotion_service_unavailable',
      };
    }
    const items = await this.findEligibleBrandIds(organizationId);
    return { baseInput: { organizationId }, items };
  }

  async prepareBrandWinners(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const brandId = this.requiredString(input.item, 'brandId');
    const service = this.resolveHarnessWinnerPromotionService();
    if (!service)
      throw new Error('HarnessWinnerPromotionService is unavailable');
    const platform =
      typeof input.platform === 'string' && input.platform.trim()
        ? input.platform
        : undefined;
    const discovery = await service.discoverTopPerformers({
      brandId,
      limit: typeof input.limit === 'number' ? input.limit : WINNERS_PER_BRAND,
      organizationId,
      ...(platform ? { platform } : {}),
    });
    return {
      baseInput: {
        contextBaseId: discovery.contextBaseId,
        organizationId,
      },
      brandId,
      items: discovery.items,
      ...(discovery.reason ? { reason: discovery.reason } : {}),
      skipped: discovery.skipped,
    };
  }

  async promoteWinnerItem(
    organizationId: string,
    input: Record<string, unknown>,
    context: ExecutionContext,
    nodeId: string,
    actionId: string,
  ): Promise<Record<string, unknown>> {
    const service = this.resolveHarnessWinnerPromotionService();
    if (!service)
      throw new Error('HarnessWinnerPromotionService is unavailable');
    try {
      return await service.promoteTopPerformer(
        organizationId,
        this.requiredString(input.contextBaseId, 'contextBaseId'),
        this.readRecord(input.item) as unknown as WinnerPromotionCandidate,
        {
          origin: 'CODE_OWNED_WORKFLOW',
          provenance: { ...hiddenExecutionRef(context), nodeId, actionId },
        },
      );
    } catch (error: unknown) {
      // A refused promotion is an access decision about this one item. It
      // writes nothing, so the brand's existing winners stay as they were, and
      // it must not fail the fan-out: the finalizers read the batch of
      // per-item results, and a failed node leaves them without one.
      if (!(error instanceof ForbiddenException)) throw error;
      this.logger?.warn('Winner promotion denied for one item', {
        executionId: context.executionId,
        organizationId,
        // The check that refused, when the denial names one: the message is the
        // same for every check, and the actor denial's own log line is dropped
        // by the workers' error-only Nest logger.
        reason: workflowActorDenialReason(error) ?? error.message,
      });
      return { denied: 1, promoted: 0, skipped: 0 };
    }
  }

  finalizeBrandWinners(
    input: Record<string, unknown>,
  ): Record<string, unknown> {
    const state = this.readRecord(input.state);
    const results = this.readBatchResults(input.batch).map((entry) =>
      this.readRecord(entry.result),
    );
    const denied = results.reduce(
      (total, result) =>
        total + (typeof result.denied === 'number' ? result.denied : 0),
      0,
    );
    const promoted = results.reduce(
      (total, result) =>
        total + (typeof result.promoted === 'number' ? result.promoted : 0),
      0,
    );
    const skipped =
      (typeof state.skipped === 'number' ? state.skipped : 0) +
      results.reduce(
        (total, result) =>
          total + (typeof result.skipped === 'number' ? result.skipped : 0),
        0,
      );
    const reason = this.readNothingPromotedReason({
      denied,
      prepareReason: state.reason,
      promoted,
      results,
    });
    if (reason) {
      this.logger?.log('Winner promotion promoted nothing for a brand', {
        brandId: state.brandId,
        reason,
      });
    }
    return {
      brandId: state.brandId,
      denied,
      promoted,
      ...(reason ? { reason } : {}),
      skipped,
      status: denied > 0 ? 'denied' : 'promoted',
    };
  }

  async finalizeOrganizationWinnerPromotion(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<WinnerPromotionWorkflowResult> {
    const state = this.readRecord(input.state);
    const discovery = this.readRecord(input.discovery);
    const results = this.readBatchResults(input.batch).map((entry) =>
      this.readRecord(entry.result),
    );
    if (state.acquired === true)
      await this.cacheService.releaseLock(this.lockKey(organizationId));
    if (state.acquired !== true)
      return this.skipped(
        AUTOMATION_WORKFLOW_IDS.HARNESS_WINNERS,
        organizationId,
        'winner_promotion_already_running',
      );
    if (typeof discovery.reason === 'string')
      return this.skipped(
        AUTOMATION_WORKFLOW_IDS.HARNESS_WINNERS,
        organizationId,
        discovery.reason,
      );
    const promoted = results.reduce(
      (sum, result) =>
        sum + (typeof result.promoted === 'number' ? result.promoted : 0),
      0,
    );
    const reason =
      promoted > 0
        ? undefined
        : results.length === 0
          ? 'no_connected_active_brand'
          : Array.from(
              new Set(
                results.flatMap((result) =>
                  typeof result.reason === 'string' ? [result.reason] : [],
                ),
              ),
            )
              .sort()
              .join(',') || 'nothing_promoted';
    return {
      action: AUTOMATION_WORKFLOW_IDS.HARNESS_WINNERS,
      brandsDenied: results.filter((result) => result.status === 'denied')
        .length,
      brandsEligible: results.length,
      brandsFailed: results.filter((result) => result.status === 'failed')
        .length,
      brandsPromoted: results.filter((result) => result.status === 'promoted')
        .length,
      organizationId,
      promoted,
      ...(reason ? { reason } : {}),
      status: 'completed',
    };
  }

  async failOrganizationWinnerPromotion(
    organizationId: string,
    input: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const acquired = this.readRecord(input.state).acquired === true;
    if (acquired)
      await this.cacheService.releaseLock(this.lockKey(organizationId));
    return { organizationId, released: acquired };
  }

  /** Why a brand's run promoted nothing, so an operator can read it in the run's output. */
  private readNothingPromotedReason(params: {
    denied: number;
    prepareReason: unknown;
    promoted: number;
    results: Array<Record<string, unknown>>;
  }): string | undefined {
    if (params.promoted > 0) return undefined;
    if (typeof params.prepareReason === 'string') return params.prepareReason;
    if (params.denied > 0) return 'promotion_denied';
    if (
      params.results.some(
        (result) => typeof result.skipped === 'number' && result.skipped > 0,
      )
    ) {
      return 'already_promoted';
    }
    return 'nothing_promoted';
  }

  /** Brands in the org with at least one connected credential, capped per sweep. */
  private async findEligibleBrandIds(
    organizationId: string,
  ): Promise<string[]> {
    const connectedCredentials = await this.prisma.credential.findMany({
      distinct: ['brandId'],
      select: { brandId: true },
      where: scopedWhere(organizationId, {
        brandId: { not: null },
        isConnected: true,
      }),
    });

    const candidateBrandIds = connectedCredentials
      .map((credential) => credential.brandId)
      .filter((brandId): brandId is string => typeof brandId === 'string');

    if (candidateBrandIds.length === 0) {
      return [];
    }

    const activeBrands = await this.prisma.brand.findMany({
      select: { id: true },
      take: MAX_BRANDS_PER_SWEEP,
      where: scopedWhere(organizationId, {
        id: { in: candidateBrandIds },
        isActive: true,
      }),
    });

    return activeBrands.map((brand) => brand.id);
  }

  private resolveHarnessWinnerPromotionService():
    | HarnessWinnerPromotionService
    | undefined {
    if (this.harnessWinnerPromotionService) {
      return this.harnessWinnerPromotionService;
    }
    return resolveOptionalProvider(
      this.moduleRef,
      HarnessWinnerPromotionService,
    );
  }

  private lockKey(organizationId: string): string {
    return `workflow-winner-promotion:${organizationId}`;
  }

  private readBatchResults(value: unknown): Array<{ result?: unknown }> {
    const batch = this.readRecord(value);
    return Array.isArray(batch.results)
      ? (batch.results as Array<{ result?: unknown }>)
      : [];
  }

  private readRecord(value: unknown): Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private requiredString(value: unknown, field: string): string {
    if (typeof value !== 'string' || value.length === 0)
      throw new Error(`${field} is required`);
    return value;
  }

  private skipped(
    action: WinnerPromotionAction,
    organizationId: string,
    reason: string,
  ): WinnerPromotionWorkflowResult {
    return {
      action,
      brandsDenied: 0,
      brandsEligible: 0,
      brandsFailed: 0,
      brandsPromoted: 0,
      organizationId,
      promoted: 0,
      reason,
      status: 'skipped',
    };
  }
}
