import type {
  ICredential,
  IPost,
  JsonApiCollectionResponse,
  PostDraftGenerationInput,
  PostDraftGenerationResult,
} from '@genfeedai/contracts/interfaces';
import { apiRequest } from '@/services/api/base-http.service';
import type { RequestScope } from '@/services/api/request-scope';

export type SchedulePost = Omit<Partial<IPost>, 'credential' | 'id'> & {
  credential?: Partial<ICredential>;
  id: string;
};

export interface ScheduleQueryOptions {
  endDate: string;
  isNewestFirst?: boolean;
  startDate: string;
}

/** The most posts the API returns in one page. */
export const SCHEDULE_PAGE_SIZE = 100;

function credentialFor(
  resource: JsonApiCollectionResponse<Partial<IPost>>['data'][number],
  included: JsonApiCollectionResponse['included'],
): Partial<ICredential> | undefined {
  const relation = resource.relationships?.credential?.data;
  if (relation && !Array.isArray(relation)) {
    const match = included?.find(
      (entry) => entry.type === relation.type && entry.id === relation.id,
    );
    return match?.attributes as Partial<ICredential> | undefined;
  }

  const nested = resource.attributes?.credential;
  return nested && typeof nested === 'object' ? nested : undefined;
}

class PostsService {
  async findScheduled(
    token: string,
    scope: RequestScope,
    options: ScheduleQueryOptions,
  ): Promise<{ data: SchedulePost[] }> {
    const response = await apiRequest<
      JsonApiCollectionResponse<Partial<IPost>>
    >(token, 'posts', {
      params: {
        brandId: scope.brandId,
        endDate: options.endDate,
        limit: SCHEDULE_PAGE_SIZE,
        organizationId: scope.organizationId,
        sort: `scheduledDate: ${options.isNewestFirst ? -1 : 1}`,
        startDate: options.startDate,
      },
    });

    return {
      data: response.data.map((resource) => ({
        ...resource.attributes,
        credential: credentialFor(resource, response.included),
        id: resource.id,
      })),
    };
  }

  generateDraft(
    token: string,
    input: PostDraftGenerationInput,
  ): Promise<PostDraftGenerationResult> {
    return apiRequest<PostDraftGenerationResult>(
      token,
      'posts/draft-generations',
      { body: { ...input }, method: 'POST' },
    );
  }
}

export const postsService = new PostsService();
