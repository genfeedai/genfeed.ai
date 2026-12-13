import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import type {
  SourcePostDraftActionInput,
  SourcePostDraftActionResult,
  SourcePostSaveResult,
} from '@genfeedai/contracts/interfaces';
import { SourcePost } from '@genfeedai/models/social/source-post.model';
import { BaseService } from '@services/core/base.service';

export class SourcePostsService extends BaseService<SourcePost> {
  constructor(token: string) {
    super(API_ENDPOINTS.SOURCE_POSTS, token, SourcePost);
  }

  public static getInstance(token: string): SourcePostsService {
    return BaseService.getDataServiceInstance(SourcePostsService, token);
  }

  async createDraft(
    postId: string,
    body: SourcePostDraftActionInput,
    options: { brandId?: string } = {},
  ): Promise<SourcePostDraftActionResult> {
    const response = await this.instance.post<SourcePostDraftActionResult>(
      `/${postId}/actions/draft`,
      body,
      { params: { brandId: options.brandId } },
    );
    return response.data;
  }

  /** Saves an imported own-account post as a Genfeed post, its media copied to the Library. */
  async saveAsPost(
    sourcePostId: string,
    options: { brandId?: string } = {},
  ): Promise<SourcePostSaveResult> {
    const response = await this.instance.post<SourcePostSaveResult>(
      `/${sourcePostId}/actions/save`,
      {},
      { params: { brandId: options.brandId } },
    );
    return response.data;
  }
}
