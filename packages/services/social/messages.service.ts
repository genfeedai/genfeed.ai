import { API_ENDPOINTS } from '@genfeedai/contracts/constants';
import type {
  IPaginatedResponse,
  SocialActionInput,
  SocialConversation,
  SocialConversationStatus,
  SocialInboxQuery,
  SocialInboxSyncEnqueueResult,
  SocialInboxUnreadCount,
  SocialInboxUnreadCountQuery,
  SocialMessage,
  SocialMessageQuery,
  SocialSuggestedReply,
} from '@genfeedai/contracts/interfaces';
import { SocialConversationModel } from '@genfeedai/models/social/social-conversation.model';
import { SocialMessageModel } from '@genfeedai/models/social/social-message.model';
import {
  BaseService,
  type JsonApiResponseDocument,
} from '@services/core/base.service';

export class SocialMessagesService extends BaseService<
  SocialConversationModel,
  SocialActionInput,
  Partial<SocialConversation>
> {
  constructor(token: string) {
    super(API_ENDPOINTS.MESSAGES, token, SocialConversationModel);
  }

  public static getInstance(token: string): SocialMessagesService {
    return BaseService.getDataServiceInstance(SocialMessagesService, token);
  }

  async suggestedReply(
    conversationId: string,
    signal?: AbortSignal,
  ): Promise<SocialSuggestedReply> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      `${conversationId}/suggested-reply`,
      {},
      { signal, timeout: 120_000 },
    );
    return this.extractResource<SocialSuggestedReply>(response.data);
  }

  list(params: SocialInboxQuery = {}): Promise<SocialConversationModel[]> {
    return this.findAll(params as Record<string, unknown>);
  }

  listPage(
    params: SocialInboxQuery = {},
    signal?: AbortSignal,
  ): Promise<IPaginatedResponse<SocialConversationModel>> {
    return this.executeWithErrorHandling(
      `GET ${this.baseURL}`,
      this.instance
        .get<JsonApiResponseDocument>('', { params, signal })
        .then((response) => response.data)
        .then(async (document) => {
          const items = await this.mapMany(document);
          return this.toPage(items, document, params);
        }),
    );
  }

  getConversation(
    id: string,
    signal?: AbortSignal,
  ): Promise<SocialConversationModel> {
    return this.findOne(id, {}, signal);
  }

  unreadCount(
    params: SocialInboxUnreadCountQuery = {},
    signal?: AbortSignal,
  ): Promise<SocialInboxUnreadCount> {
    return this.executeWithErrorHandling(
      `GET ${this.baseURL}/unread-count`,
      this.instance
        .get<JsonApiResponseDocument>('/unread-count', { params, signal })
        .then((response) =>
          this.extractResource<SocialInboxUnreadCount>(response.data),
        ),
    );
  }

  /**
   * Marks the conversation read for the current user. `seenInboundSequence`
   * is the conversation's `inboundSequence` the caller rendered before
   * deciding to mark it read — every reply ingested after that view stays
   * unread, even when the receipt arrives late or from a stale tab.
   */
  markRead(
    conversationId: string,
    seenInboundSequence?: number,
    signal?: AbortSignal,
  ): Promise<SocialConversationModel> {
    return this.executeWithErrorHandling(
      `PATCH ${this.baseURL}/${conversationId}/read`,
      this.instance
        .patch<JsonApiResponseDocument>(
          `/${conversationId}/read`,
          typeof seenInboundSequence === 'number'
            ? { seenInboundSequence }
            : {},
          { signal },
        )
        .then((response) => this.mapOne(response.data)),
    );
  }

  markAllRead(
    params: {
      allBrands?: boolean;
      brandId?: string;
      conversationType?: string;
      credentialId?: string;
      platform?: string;
    } = {},
    signal?: AbortSignal,
  ): Promise<SocialInboxUnreadCount> {
    return this.executeWithErrorHandling(
      `PATCH ${this.baseURL}/read-all`,
      this.instance
        .patch<JsonApiResponseDocument>('/read-all', params, { signal })
        .then((response) =>
          this.extractResource<SocialInboxUnreadCount>(response.data),
        ),
    );
  }

  listMessages(
    conversationId: string,
    params: SocialMessageQuery = {},
    signal?: AbortSignal,
  ): Promise<SocialMessageModel[]> {
    return this.executeWithErrorHandling(
      `GET ${this.baseURL}/${conversationId}/messages`,
      this.instance
        .get<JsonApiResponseDocument>(`/${conversationId}/messages`, {
          params,
          signal,
        })
        .then((response) => response.data)
        .then((document) =>
          this.extractCollection<Partial<SocialMessage>>(document).map(
            (item) => new SocialMessageModel(item),
          ),
        ),
    );
  }

  listMessagesPage(
    conversationId: string,
    params: SocialMessageQuery = {},
    signal?: AbortSignal,
  ): Promise<IPaginatedResponse<SocialMessageModel>> {
    return this.executeWithErrorHandling(
      `GET ${this.baseURL}/${conversationId}/messages`,
      this.instance
        .get<JsonApiResponseDocument>(`/${conversationId}/messages`, {
          params,
          signal,
        })
        .then((response) => response.data)
        .then((document) => {
          const items = this.extractCollection<Partial<SocialMessage>>(
            document,
          ).map((item) => new SocialMessageModel(item));
          return this.toPage(items, document, params);
        }),
    );
  }

  createDraft(
    conversationId: string,
    input: SocialActionInput,
  ): Promise<SocialMessageModel> {
    return this.postMessageAction(conversationId, 'drafts', input);
  }

  approveDraft(
    conversationId: string,
    messageId: string,
  ): Promise<SocialMessageModel> {
    return this.patchDraft(conversationId, messageId, { status: 'approved' });
  }

  rejectDraft(
    conversationId: string,
    messageId: string,
    reason?: string,
  ): Promise<SocialMessageModel> {
    return this.patchDraft(conversationId, messageId, {
      reason,
      status: 'rejected',
    });
  }

  postReply(
    conversationId: string,
    input: SocialActionInput,
  ): Promise<SocialMessageModel> {
    return this.postMessageAction(conversationId, 'replies', input);
  }

  sendDm(
    conversationId: string,
    input: SocialActionInput,
  ): Promise<SocialMessageModel> {
    return this.postMessageAction(conversationId, 'dms', input);
  }

  updateStatus(
    conversationId: string,
    status: SocialConversationStatus,
  ): Promise<SocialConversationModel> {
    return this.patch(conversationId, { status });
  }

  updateTags(
    conversationId: string,
    tags: string[],
  ): Promise<SocialConversationModel> {
    return this.patch(conversationId, { tags });
  }

  assignOwner(
    conversationId: string,
    assignedOwnerId: string | null,
  ): Promise<SocialConversationModel> {
    // Sent via the raw client rather than `patch()` because unassigning
    // requires an explicit `null`, which `patch()` strips as an empty value.
    return this.executeWithErrorHandling(
      `PATCH ${this.baseURL}/${conversationId}`,
      this.instance
        .patch<JsonApiResponseDocument>(`/${conversationId}`, {
          assignedOwnerId,
        })
        .then((response) => this.mapOne(response.data)),
    );
  }

  syncYoutube(
    limit = 25,
    credentialId?: string,
  ): Promise<SocialInboxSyncEnqueueResult> {
    return this.enqueueSync('/youtube/sync', limit, credentialId);
  }

  syncFacebook(
    limit = 25,
    credentialId?: string,
  ): Promise<SocialInboxSyncEnqueueResult> {
    return this.enqueueSync('/facebook/sync', limit, credentialId);
  }

  syncThreads(
    limit = 25,
    credentialId?: string,
  ): Promise<SocialInboxSyncEnqueueResult> {
    return this.enqueueSync('/threads/sync', limit, credentialId);
  }

  syncInstagram(
    limit = 25,
    credentialId?: string,
  ): Promise<SocialInboxSyncEnqueueResult> {
    return this.enqueueSync('/instagram/sync', limit, credentialId);
  }

  syncInstagramDms(
    limit = 25,
    credentialId?: string,
  ): Promise<SocialInboxSyncEnqueueResult> {
    return this.enqueueSync('/instagram/dms/sync', limit, credentialId);
  }

  syncX(
    limit = 25,
    credentialId?: string,
  ): Promise<SocialInboxSyncEnqueueResult> {
    return this.enqueueSync('/x/sync', limit, credentialId);
  }

  syncXDms(
    limit = 25,
    credentialId?: string,
  ): Promise<SocialInboxSyncEnqueueResult> {
    return this.enqueueSync('/x/dms/sync', limit, credentialId);
  }

  syncLinkedIn(
    limit = 25,
    credentialId?: string,
  ): Promise<SocialInboxSyncEnqueueResult> {
    return this.enqueueSync('/linkedin/sync', limit, credentialId);
  }

  syncLinkedInDms(
    limit = 25,
    credentialId?: string,
  ): Promise<SocialInboxSyncEnqueueResult> {
    return this.enqueueSync('/linkedin/dms/sync', limit, credentialId);
  }

  private enqueueSync(
    path: string,
    limit: number,
    credentialId?: string,
  ): Promise<SocialInboxSyncEnqueueResult> {
    return this.executeWithErrorHandling(
      `POST ${this.baseURL}${path}`,
      this.instance
        .post<SocialInboxSyncEnqueueResult>(path, {
          ...(credentialId ? { credentialId } : {}),
          limit,
        })
        .then((response) => response.data),
    );
  }

  private postMessageAction(
    conversationId: string,
    action: 'dms' | 'drafts' | 'replies' | string,
    input: Partial<SocialActionInput> & { reason?: string },
  ): Promise<SocialMessageModel> {
    return this.executeWithErrorHandling(
      `POST ${this.baseURL}/${conversationId}/${action}`,
      this.instance
        .post<JsonApiResponseDocument>(`/${conversationId}/${action}`, input)
        .then((response) => response.data)
        .then(
          (document) =>
            new SocialMessageModel(
              this.extractResource<Partial<SocialMessage>>(document),
            ),
        ),
    );
  }

  private patchDraft(
    conversationId: string,
    messageId: string,
    input: { status: 'approved' | 'rejected'; reason?: string },
  ): Promise<SocialMessageModel> {
    const path = `/${conversationId}/drafts/${messageId}`;
    return this.executeWithErrorHandling(
      `PATCH ${this.baseURL}${path}`,
      this.instance
        .patch<JsonApiResponseDocument>(path, input)
        .then((response) => response.data)
        .then(
          (document) =>
            new SocialMessageModel(
              this.extractResource<Partial<SocialMessage>>(document),
            ),
        ),
    );
  }

  private toPage<T>(
    items: T[],
    document: JsonApiResponseDocument,
    params: { limit?: number; page?: number },
  ): IPaginatedResponse<T> {
    const pagination = document.links?.pagination;
    const page = pagination?.page ?? params.page ?? 1;
    const pageSize = Math.max(
      1,
      pagination?.limit ?? params.limit ?? items.length,
    );
    const total = pagination?.total ?? items.length;
    const totalPages =
      pagination?.pages ?? Math.max(1, Math.ceil(total / pageSize));

    return {
      hasNext: page < totalPages,
      hasPrevious: page > 1,
      items,
      page,
      pageSize,
      total,
      totalPages,
    };
  }
}
