import { ActivityRecorderService } from '@api/services/activity-recording/activity-recorder.service';
import { PrismaService } from '@api/shared/modules/prisma/prisma.service';
import { scopedWhere } from '@api/tenancy/scoped-where';
import { ActivityKey, ActivitySource } from '@genfeedai/contracts';
import { LoggerService } from '@libs/logger/logger.service';
import { Traced } from '@libs/tracing/traced';
import { Injectable } from '@nestjs/common';

/** Default per-brand debounce window for passive drafts landing in Approvals. */
export const DRAFTS_READY_DEBOUNCE_WINDOW_MS = 15 * 60 * 1000;
export const DRAFTS_READY_SOURCE_TYPE = 'brand_drafts_ready';

export interface DraftsReadyNotificationPayload {
  version: 1;
  kind: 'drafts_ready';
  brandId: string;
  draftCount: number;
  turboRunId?: string;
}

export interface NotifyDraftsReadyInput {
  organizationId: string;
  brandId: string;
  userId: string;
  draftCount: number;
  turboRunId?: string;
  occurredAt?: Date;
  windowMs?: number;
}

export function formatDraftsReadySummary(draftCount: number): string {
  return draftCount === 1
    ? '1 draft is ready for review in Approvals.'
    : `${draftCount} drafts are ready for review in Approvals.`;
}

/**
 * Raises a debounced `publishing.drafts_ready` notification when passive drafts
 * land in Publishing > Approvals. Debounced per brand so a burst of drafts in
 * the same batch window emits at most one notification per brand.
 */
@Traced()
@Injectable()
export class DraftsReadyNotificationService {
  private readonly context = {
    service: DraftsReadyNotificationService.name,
  };

  constructor(
    private readonly prisma: PrismaService,
    private readonly activityRecorder: ActivityRecorderService,
    private readonly logger: LoggerService,
  ) {}

  async notifyDraftsReady(
    input: NotifyDraftsReadyInput,
  ): Promise<string | null> {
    const { brandId, draftCount, organizationId, turboRunId, userId } = input;
    if (!organizationId || !brandId || !userId || draftCount < 1) {
      return null;
    }

    const occurredAt = input.occurredAt ?? new Date();
    const windowMs = input.windowMs ?? DRAFTS_READY_DEBOUNCE_WINDOW_MS;
    const windowStart = new Date(occurredAt.getTime() - windowMs);
    const windowBucket = Math.floor(occurredAt.getTime() / windowMs);
    const deduplicationKey = `${ActivityKey.DRAFTS_READY_FOR_REVIEW}/${organizationId}/${brandId}/${windowBucket}`;
    const payload: DraftsReadyNotificationPayload = {
      brandId,
      draftCount,
      kind: 'drafts_ready',
      ...(turboRunId ? { turboRunId } : {}),
      version: 1,
    };

    try {
      const recorded = await this.prisma.$transaction(async (transaction) => {
        const recent = await transaction.notificationEvent.findFirst({
          select: { id: true },
          where: scopedWhere(organizationId, {
            eventKey: ActivityKey.DRAFTS_READY_FOR_REVIEW,
            occurredAt: { gte: windowStart },
            sourceId: brandId,
            sourceType: DRAFTS_READY_SOURCE_TYPE,
          }),
        });
        if (recent) {
          return null;
        }

        return this.activityRecorder.recordInTransaction(transaction, {
          alert: {
            deduplicationKey,
            occurredAt,
            payload: { ...payload },
            source: { id: brandId, type: DRAFTS_READY_SOURCE_TYPE },
          },
          brandId,
          entityId: turboRunId ?? brandId,
          entityModel: turboRunId ? 'TurboRun' : 'Brand',
          key: ActivityKey.DRAFTS_READY_FOR_REVIEW,
          organizationId,
          source: ActivitySource.POST_GENERATION,
          userId,
          value: formatDraftsReadySummary(draftCount),
        });
      });
      if (!recorded) {
        return null;
      }
      await this.activityRecorder.afterCommit(recorded.commit);
      return recorded.activity.id;
    } catch (error: unknown) {
      this.logger.warn('Failed to send drafts-ready notification', {
        ...this.context,
        brandId,
        error,
        organizationId,
        turboRunId,
      });
      return null;
    }
  }
}
