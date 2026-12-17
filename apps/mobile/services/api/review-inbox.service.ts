import type {
  IReviewInboxDecisionRequest,
  IReviewInboxDecisionResult,
  IReviewInboxItem,
  IScheduledReleaseBatchReview,
  JsonApiCollectionResponse,
  JsonApiSingleResponse,
} from '@genfeedai/contracts/interfaces';
import { apiRequest } from '@/services/api/base-http.service';
import type { RequestScope } from '@/services/api/request-scope';

const REVIEW_INBOX_ENDPOINT = 'review-inbox';

class ReviewInboxService {
  async findPending(
    token: string,
    scope: RequestScope,
  ): Promise<{ data: IReviewInboxItem[] }> {
    const response = await apiRequest<
      JsonApiCollectionResponse<Omit<IReviewInboxItem, 'id'>>
    >(token, REVIEW_INBOX_ENDPOINT, { params: { brandId: scope.brandId } });

    return {
      data: response.data.flatMap((resource) =>
        resource.attributes
          ? [{ ...resource.attributes, id: resource.id }]
          : [],
      ),
    };
  }

  async findBatch(
    token: string,
    approvalId: string,
  ): Promise<{ data: IScheduledReleaseBatchReview }> {
    const batch = await apiRequest<IScheduledReleaseBatchReview>(
      token,
      `${REVIEW_INBOX_ENDPOINT}/batches/${encodeURIComponent(approvalId)}`,
    );
    if (!Array.isArray(batch?.posts)) {
      throw new Error('This batch could not be read.');
    }

    return { data: batch };
  }

  async decide(
    token: string,
    request: IReviewInboxDecisionRequest,
  ): Promise<IReviewInboxDecisionResult> {
    const response = await apiRequest<
      JsonApiSingleResponse<Omit<IReviewInboxDecisionResult, 'id'>>
    >(token, `${REVIEW_INBOX_ENDPOINT}/decisions`, {
      body: { ...request },
      method: 'POST',
    });
    if (!response.data?.attributes) {
      throw new Error('The decision was not confirmed. Refresh and check it.');
    }

    return { ...response.data.attributes, id: response.data.id };
  }
}

export const reviewInboxService = new ReviewInboxService();
