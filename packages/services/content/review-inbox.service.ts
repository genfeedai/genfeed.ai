import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import {
  type IPublishApprovalHistoryItem,
  type IReviewInboxBatchDecisionRequest,
  type IReviewInboxBatchDecisionResult,
  type IReviewInboxCount,
  type IReviewInboxDecisionRequest,
  type IReviewInboxDecisionResult,
  type IReviewInboxItem,
  type IReviewInboxListQuery,
  type IScheduledReleaseBatchReview,
  REVIEW_INBOX_BATCH_DECISION_MAX_ITEMS,
} from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  deserializeCollection,
  deserializeResource,
  type JsonApiResponseDocument,
} from '@services/core/json-api';
import { logger } from '@services/core/logger.service';
import { isCancelledRequest } from '@services/core/operation-error';

/**
 * The batch page reads `posts` straight off the response, so a body that is
 * not a batch (an error document, an empty collection) has to fail the request
 * and show the page's load-failed state rather than crash the page.
 */
function isScheduledReleaseBatchReview(
  value: unknown,
): value is IScheduledReleaseBatchReview {
  return (
    typeof value === 'object' &&
    value !== null &&
    'approvalId' in value &&
    typeof value.approvalId === 'string' &&
    'posts' in value &&
    Array.isArray(value.posts)
  );
}

/** A read the page dropped for a newer one is not a failure. */
function reportFailedRead(message: string, error: unknown): void {
  if (!isCancelledRequest(error)) logger.error(message, error);
}

/**
 * Workflow review gates and MCP approvals waiting on a human (#7340). Turbo
 * run drafts stay on {@link TurboRunsService}.
 */
export class ReviewInboxService extends HTTPBaseService {
  constructor(token: string) {
    super(
      `${EnvironmentService.apiEndpoint}${API_ENDPOINTS.REVIEW_INBOX}`,
      token,
    );
  }

  public static getInstance(token: string): ReviewInboxService {
    return HTTPBaseService.getBaseServiceInstance(ReviewInboxService, token);
  }

  /**
   * `brandId` selects the brand the page shows; the API's selected-tenant read
   * scope honours it and falls back to the session brand without it.
   */
  async getPendingItems(
    query: IReviewInboxListQuery,
    signal?: AbortSignal,
  ): Promise<IReviewInboxItem[]> {
    try {
      const response = await this.instance.get<JsonApiResponseDocument>('', {
        params: query,
        signal,
      });
      return deserializeCollection<IReviewInboxItem>(response.data);
    } catch (error) {
      reportFailedRead('GET /review-inbox failed', error);
      throw error;
    }
  }

  /** Drafts and requests waiting for the viewer, for the menu badge. */
  async getWaitingCount(
    query: IReviewInboxListQuery,
    signal?: AbortSignal,
  ): Promise<number> {
    try {
      const response = await this.instance.get<IReviewInboxCount>('/count', {
        params: query,
        signal,
      });
      return response.data.waitingCount;
    } catch (error) {
      reportFailedRead('GET /review-inbox/count failed', error);
      throw error;
    }
  }

  /** The latest publish approvals, with how each yes was given. */
  async getApprovalHistory(
    query: IReviewInboxListQuery,
    signal?: AbortSignal,
  ): Promise<IPublishApprovalHistoryItem[]> {
    try {
      const response = await this.instance.get<JsonApiResponseDocument>(
        '/history',
        { params: query, signal },
      );
      return deserializeCollection<IPublishApprovalHistoryItem>(response.data);
    } catch (error) {
      reportFailedRead('GET /review-inbox/history failed', error);
      throw error;
    }
  }

  /** Every post of a scheduled release batch, for the review page (#10134). */
  async getBatch(
    approvalId: string,
    signal?: AbortSignal,
  ): Promise<IScheduledReleaseBatchReview> {
    try {
      const response = await this.instance.get<IScheduledReleaseBatchReview>(
        `/batches/${encodeURIComponent(approvalId)}`,
        { signal },
      );
      if (!isScheduledReleaseBatchReview(response.data)) {
        throw new Error('GET /review-inbox/batches returned no batch');
      }
      return response.data;
    } catch (error) {
      reportFailedRead('GET /review-inbox/batches failed', error);
      throw error;
    }
  }

  async decide(
    request: IReviewInboxDecisionRequest,
  ): Promise<IReviewInboxDecisionResult> {
    try {
      const response = await this.instance.post<JsonApiResponseDocument>(
        '/decisions',
        request,
      );
      return deserializeResource<IReviewInboxDecisionResult>(response.data);
    } catch (error) {
      logger.error('POST /review-inbox/decisions failed', error);
      throw error;
    }
  }

  /**
   * Answers an agent question listed in the inbox. The answer goes through
   * the thread's own route, the one the chat uses, so there is a single
   * answer path and the thread's access rules apply.
   */
  async answerQuestion(request: {
    answer: string;
    optionIds?: string[];
    requestId: string;
    threadId: string;
  }): Promise<void> {
    try {
      await this.instance.post(
        `${EnvironmentService.apiEndpoint}/agent/threads/${encodeURIComponent(
          request.threadId,
        )}/input-requests/${encodeURIComponent(request.requestId)}/responses`,
        {
          answer: request.answer,
          ...(request.optionIds ? { optionIds: request.optionIds } : {}),
        },
      );
    } catch (error) {
      logger.error('POST agent input request response failed', error);
      throw error;
    }
  }

  /**
   * Decides many items with one request per {@link REVIEW_INBOX_BATCH_DECISION_MAX_ITEMS}
   * ids. A request that fails outright reports its ids as failed, so earlier
   * chunks still count.
   */
  async decideMany(
    request: IReviewInboxBatchDecisionRequest,
  ): Promise<IReviewInboxBatchDecisionResult> {
    const result: IReviewInboxBatchDecisionResult = {
      decided: [],
      failed: [],
    };
    for (
      let start = 0;
      start < request.itemIds.length;
      start += REVIEW_INBOX_BATCH_DECISION_MAX_ITEMS
    ) {
      const itemIds = request.itemIds.slice(
        start,
        start + REVIEW_INBOX_BATCH_DECISION_MAX_ITEMS,
      );
      try {
        const response =
          await this.instance.post<IReviewInboxBatchDecisionResult>(
            '/decisions/batch',
            { ...request, itemIds },
          );
        result.decided.push(...response.data.decided);
        result.failed.push(...response.data.failed);
      } catch (error) {
        logger.error('POST /review-inbox/decisions/batch failed', error);
        const message =
          error instanceof Error ? error.message : 'Decision failed';
        result.failed.push(...itemIds.map((itemId) => ({ itemId, message })));
      }
    }
    return result;
  }
}
