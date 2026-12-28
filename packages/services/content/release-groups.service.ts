import {
  type CredentialPlatform,
  type PostCategory,
  type ReleaseStatus,
  type ReleaseTargetSource,
  TargetExecutionState,
} from '@genfeedai/contracts';
import type {
  CreateReleaseGroupInput,
  RecurrencePreviewInput,
  RecurrencePreviewResult,
  UpdateChannelTargetInput,
  UpdateRecurrenceSeriesInput,
  UpdateReleaseGroupInput,
} from '@genfeedai/contracts/api-types/contracts';
import type { ScheduleRecoveryFrom } from '@genfeedai/contracts/api-types/contracts/scheduler.contract';
import { API_ENDPOINTS, MAX_PAGE_SIZE } from '@genfeedai/contracts/constants';
import type {
  IPaginatedResponse,
  IReleaseGroup,
  PostSpacingWarning,
} from '@genfeedai/contracts/interfaces';
import { EnvironmentService } from '@services/core/environment.service';
import { HTTPBaseService } from '@services/core/interceptor.service';
import {
  deserializeResource,
  extractCollection,
  type JsonApiResponseDocument,
} from '@services/core/json-api';

/**
 * Calendar window plus its filters. `status` narrows the release; the remaining
 * filters are target-scoped, so a release stays in the result when *any* of its
 * channel targets matches.
 *
 * Array values are serialized as repeated query keys by
 * {@link HTTPBaseService}'s params serializer, which is the shape
 * `PostGroupsQueryDto` normalizes.
 */
export interface ReleaseGroupListQuery {
  brandId?: string;
  campaignId?: string;
  contentType?: PostCategory[];
  credentialId?: string[];
  endDate?: string;
  executionState?: TargetExecutionState[];
  limit?: number;
  page?: number;
  platform?: CredentialPlatform[];
  publicationState?: 'posted' | 'not-posted';
  search?: string;
  source?: ReleaseTargetSource[];
  sort?:
    | 'createdAt: -1'
    | 'createdAt: 1'
    | 'scheduledDate: -1'
    | 'scheduledDate: 1'
    | 'updatedAt: -1'
    | 'updatedAt: 1';
  startDate?: string;
  status?: ReleaseStatus[];
}

/** Safety ceiling for {@link ReleaseGroupsService.findAllPages}. */
const MAX_RELEASE_PAGES = 50;

export class ReleaseGroupsService extends HTTPBaseService {
  constructor(token: string) {
    super(
      `${EnvironmentService.apiEndpoint}${API_ENDPOINTS.POST_GROUPS}`,
      token,
    );
  }

  public static getInstance(token: string): ReleaseGroupsService {
    return HTTPBaseService.getBaseServiceInstance(
      ReleaseGroupsService,
      token,
    ) as ReleaseGroupsService;
  }

  /**
   * One server page. The API pages every release read (20 by default), so a
   * caller that needs every release in a window uses {@link findAllPages}.
   */
  async findAll(
    query: ReleaseGroupListQuery,
    signal?: AbortSignal,
  ): Promise<IReleaseGroup[]> {
    const response = await this.instance.get<JsonApiResponseDocument>('', {
      params: query,
      signal,
    });

    return extractCollection<IReleaseGroup>(response.data);
  }

  /** Every release matching the query, walking the server pages. */
  async findAllPages(
    query: Omit<ReleaseGroupListQuery, 'limit' | 'page'>,
    signal?: AbortSignal,
  ): Promise<IReleaseGroup[]> {
    const first = await this.findAllPage(
      { ...query, limit: MAX_PAGE_SIZE, page: 1 },
      signal,
    );
    const releases = [...first.items];
    const lastPage = Math.min(first.totalPages, MAX_RELEASE_PAGES);

    for (let page = 2; page <= lastPage; page += 1) {
      const next = await this.findAllPage(
        { ...query, limit: MAX_PAGE_SIZE, page },
        signal,
      );
      releases.push(...next.items);
    }

    return releases;
  }

  async findAllPage(
    query: ReleaseGroupListQuery,
    signal?: AbortSignal,
  ): Promise<IPaginatedResponse<IReleaseGroup>> {
    const response = await this.instance.get<JsonApiResponseDocument>('', {
      params: query,
      signal,
    });
    const items = extractCollection<IReleaseGroup>(response.data);
    const pagination = response.data.links?.pagination;
    const page = pagination?.page ?? query.page ?? 1;
    const pageSize = Math.max(
      1,
      pagination?.limit ?? query.limit ?? items.length,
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

  async releaseSpacing(
    releaseIds: string[],
    signal?: AbortSignal,
  ): Promise<PostSpacingWarning[]> {
    const warnings: PostSpacingWarning[] = [];
    for (let start = 0; start < releaseIds.length; start += 100) {
      const response = await this.instance.post<{
        warnings: PostSpacingWarning[];
      }>(
        `${EnvironmentService.apiEndpoint}${API_ENDPOINTS.SCHEDULES}/spacing`,
        { releaseIds: releaseIds.slice(start, start + 100) },
        { signal },
      );
      warnings.push(...response.data.warnings);
    }
    return warnings;
  }

  async findOne(releaseId: string): Promise<IReleaseGroup> {
    return this.getOne(releaseId);
  }

  async create(
    input: CreateReleaseGroupInput,
    signal?: AbortSignal,
  ): Promise<IReleaseGroup> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      '',
      input,
      { signal },
    );
    return deserializeResource<IReleaseGroup>(response.data);
  }

  async getOne(groupId: string, signal?: AbortSignal): Promise<IReleaseGroup> {
    const response = await this.instance.get<JsonApiResponseDocument>(
      `/${groupId}`,
      { signal },
    );
    return deserializeResource<IReleaseGroup>(response.data);
  }

  async preview(
    input: RecurrencePreviewInput,
    signal?: AbortSignal,
  ): Promise<RecurrencePreviewResult> {
    const response = await this.instance.post<RecurrencePreviewResult>(
      '/recurrence/preview',
      input,
      { signal },
    );
    return response.data;
  }

  async pauseFuture(groupId: string): Promise<IReleaseGroup> {
    return this.postSeriesAction(groupId, 'pause');
  }

  async resumeFuture(groupId: string): Promise<IReleaseGroup> {
    return this.postSeriesAction(groupId, 'resume');
  }

  async cancelFuture(groupId: string): Promise<IReleaseGroup> {
    return this.postSeriesAction(groupId, 'cancel-future');
  }

  async editFuture(
    groupId: string,
    input: UpdateRecurrenceSeriesInput,
  ): Promise<IReleaseGroup> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/${groupId}/series/future`,
      input,
    );
    return deserializeResource<IReleaseGroup>(response.data);
  }

  private async postSeriesAction(
    groupId: string,
    action: 'cancel-future' | 'pause' | 'resume',
  ): Promise<IReleaseGroup> {
    const patchAction =
      action === 'pause'
        ? 'series-pause'
        : action === 'resume'
          ? 'series-resume'
          : 'series-cancel-future';
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/${groupId}`,
      { action: patchAction },
    );
    return deserializeResource<IReleaseGroup>(response.data);
  }

  async pause(groupId: string): Promise<IReleaseGroup> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/${groupId}`,
      { action: 'pause' },
    );
    return deserializeResource<IReleaseGroup>(response.data);
  }

  /**
   * Puts paused targets back on their schedule. With a `targetId` only that
   * target is resumed and approved; held siblings stay paused.
   */
  async resume(groupId: string, targetId?: string): Promise<IReleaseGroup> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/${groupId}`,
      targetId ? { action: 'resume', targetId } : { action: 'resume' },
    );
    return deserializeResource<IReleaseGroup>(response.data);
  }

  async cancel(groupId: string): Promise<IReleaseGroup> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/${groupId}`,
      { action: 'cancel' },
    );
    return deserializeResource<IReleaseGroup>(response.data);
  }

  /**
   * Brings a cancelled release back on the same record: as a draft, or
   * scheduled again when a future `scheduledDate` is given.
   */
  async reopen(
    groupId: string,
    scheduledDate?: string,
  ): Promise<IReleaseGroup> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/${groupId}`,
      scheduledDate
        ? { action: 'reopen', scheduledDate }
        : { action: 'reopen' },
    );
    return deserializeResource<IReleaseGroup>(response.data);
  }

  /**
   * Partial edit of a release's shared fields — the release-level reschedule
   * path when `scheduledDate` is supplied.
   */
  async update(
    groupId: string,
    input: UpdateReleaseGroupInput,
  ): Promise<IReleaseGroup> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/${groupId}`,
      input,
    );
    return deserializeResource<IReleaseGroup>(response.data);
  }

  /**
   * Publish again at the drop time through the existing release contract: a new
   * scheduled occurrence for live posts, or a reschedule for unpublished ones.
   */
  async republishAt(
    groupId: string,
    scheduledDate: string,
  ): Promise<IReleaseGroup> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/${groupId}`,
      { action: 'republish', scheduledDate },
    );
    return deserializeResource<IReleaseGroup>(response.data);
  }

  /**
   * Partial edit of a single channel target. Covers a per-target reschedule
   * (`scheduledDate`) and a manual retry of a failed target
   * (`executionState: scheduled`), which the API turns into a fresh publish
   * attempt rather than a bare column write.
   */
  async updateTarget(
    groupId: string,
    targetId: string,
    input: UpdateChannelTargetInput,
  ): Promise<IReleaseGroup> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/${groupId}/targets/${targetId}`,
      input,
    );
    return deserializeResource<IReleaseGroup>(response.data);
  }

  /**
   * Closes a quote X would not take through the API as posted by the person.
   * `postUrl` is the link they pasted; empty when they gave none.
   */
  async completeManualPost(
    groupId: string,
    targetId: string,
    postUrl: string,
  ): Promise<IReleaseGroup> {
    return this.updateTarget(groupId, targetId, {
      error: null,
      executionState: TargetExecutionState.PUBLISHED,
      ...(postUrl ? { url: postUrl } : {}),
    });
  }

  /** Closes a quote the person chose not to post by hand. */
  async skipManualPost(
    groupId: string,
    targetId: string,
  ): Promise<IReleaseGroup> {
    return this.updateTarget(groupId, targetId, {
      error: null,
      executionState: TargetExecutionState.SKIPPED,
    });
  }

  async publishNow(groupId: string): Promise<IReleaseGroup> {
    const response = await this.instance.patch<JsonApiResponseDocument>(
      `/${groupId}`,
      { action: 'publish-now' },
    );
    return deserializeResource<IReleaseGroup>(response.data);
  }

  async ensureFromPost(postId: string): Promise<IReleaseGroup> {
    const response = await this.instance.post<JsonApiResponseDocument>(
      '/from-post',
      { postId },
    );
    return deserializeResource<IReleaseGroup>(response.data);
  }

  async scheduleTarget(
    groupId: string,
    targetId: string,
    scheduledDate: string,
  ): Promise<IReleaseGroup> {
    return this.updateTarget(groupId, targetId, {
      action: 'schedule',
      scheduledDate,
    } as UpdateChannelTargetInput);
  }

  /**
   * The server sets the publish time. A stopped schedule, when supplied, only
   * identifies the attempt the member saw so a replay cannot replace a newer one.
   */
  async publishTargetNow(
    groupId: string,
    targetId: string,
    recoveryFrom?: ScheduleRecoveryFrom,
  ): Promise<IReleaseGroup> {
    return this.updateTarget(groupId, targetId, {
      action: 'publish-now',
      ...(recoveryFrom ? { recoveryFrom } : {}),
    } as UpdateChannelTargetInput);
  }

  async publishTargetViaTikTokApp(
    groupId: string,
    targetId: string,
  ): Promise<IReleaseGroup> {
    return this.updateTarget(groupId, targetId, {
      action: 'publish-via-tiktok-app',
    } as UpdateChannelTargetInput);
  }
}
