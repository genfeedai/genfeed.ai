import type {
  IPostFollowUp,
  IPublishingProviderReadiness,
  IReleaseGroup,
  IReleasePolicyHold,
  IScheduledReleaseBatchItemError,
  IScheduledReleaseBatchPost,
  IScheduledReleaseBatchResult,
  PostSpacingWarning,
} from '@genfeedai/contracts/interfaces';
import type { BaseApiClient } from './base-api-client';
import { withProviderDraftTargets } from './provider-draft.util';

export type ScheduledReleaseControlAction =
  | 'cancel'
  | 'pause'
  | 'reopen'
  | 'publish-now'
  | 'resume';

export interface SchedulerCapabilityListOptions {
  includeHidden?: boolean;
  includePlanned?: boolean;
}

export interface ValidateSchedulerTargetInput {
  caption?: string;
  credentialId?: string;
  media?: Array<Record<string, unknown>>;
  platform: string;
  publishMode?: string;
  scheduledDate?: string;
  settings?: Record<string, unknown>;
  visibility?: string;
}

/**
 * Scheduler release lifecycle, channel-capability, and brand-readiness proxy.
 * The MCP layer forwards canonical scheduler requests unchanged; validation,
 * organization scope, state transitions, idempotency, credential diagnostics,
 * and publishing rules remain API-owned.
 */
export class SchedulerClient {
  constructor(private readonly base: BaseApiClient) {}

  releaseSpacing(releaseIds: string[]): Promise<PostSpacingWarning[]> {
    return this.base.request(
      'checking post spacing',
      async (http) => {
        const response = await http.post('/schedules/spacing', { releaseIds });
        return this.base.unwrapObject<{ warnings: PostSpacingWarning[] }>(
          response,
        ).warnings;
      },
      this.base.failWithDetail('Failed to check post spacing'),
    );
  }

  createScheduledRelease(
    release: Record<string, unknown>,
    idempotencyKey?: string,
  ): Promise<IReleaseGroup> {
    this.base.logger.debug('Creating scheduled release');

    return this.base.request(
      'creating scheduled release',
      async (http) => {
        const response = await http.post('/post-groups', release, {
          ...(idempotencyKey
            ? { headers: { 'idempotency-key': idempotencyKey } }
            : {}),
        });
        return withProviderDraftTargets(
          this.base.unwrapResource<IReleaseGroup>(response),
        );
      },
      this.base.failWithDetail('Failed to create scheduled release'),
    );
  }

  /** The releases of a batch the API would refuse, by position (#10134). */
  validateScheduledReleaseBatch(
    releases: readonly unknown[],
  ): Promise<IScheduledReleaseBatchItemError[]> {
    return this.base.request(
      'validating scheduled releases',
      async (http) => {
        const response = await http.post('/post-groups/batch/validate', {
          releases,
        });
        const body = response.data?.data ?? response.data;
        return Array.isArray(body?.errors) ? body.errors : [];
      },
      this.base.failWithDetail('Failed to validate scheduled releases'),
    );
  }

  /** The releases as a reviewer reads them: text, media in slide order, time, account. */
  previewScheduledReleaseBatch(
    releases: readonly unknown[],
  ): Promise<IScheduledReleaseBatchPost[]> {
    return this.base.request(
      'previewing scheduled releases',
      async (http) => {
        const response = await http.post('/post-groups/batch/preview', {
          releases,
        });
        const body = response.data?.data ?? response.data;
        return Array.isArray(body?.posts) ? body.posts : [];
      },
      this.base.failWithDetail('Failed to preview scheduled releases'),
    );
  }

  /**
   * The brand Policy holds that releases a call would create, or an existing
   * release's `action`, would meet. Reads only; nothing is created or changed.
   */
  previewReleasePolicyHolds(
    input:
      | { releases: readonly unknown[] }
      | {
          action: 'publish-now' | 'reopen' | 'resume';
          releaseId: string;
          scheduledDate?: string;
        },
  ): Promise<IReleasePolicyHold[]> {
    return this.base.request(
      'previewing release policy holds',
      async (http) => {
        const response = await http.post('/post-groups/policy-preview', input);
        const body = response.data?.data ?? response.data;
        return Array.isArray(body?.holds) ? body.holds : [];
      },
      this.base.failWithDetail('Failed to preview release policy holds'),
    );
  }

  /**
   * Creates the batch's releases; a bad one is reported by position, the rest
   * go. `indexes` limits it to the posts the reviewer kept (#13003).
   */
  createScheduledReleaseBatch(
    releases: readonly unknown[],
    idempotencyKey: string,
    indexes?: readonly number[],
  ): Promise<IScheduledReleaseBatchResult> {
    return this.base.request(
      'creating scheduled releases',
      async (http) => {
        const response = await http.post('/post-groups/batch', {
          idempotencyKey,
          ...(indexes ? { indexes } : {}),
          releases,
        });
        const body = response.data?.data ?? response.data;
        return {
          created: Array.isArray(body?.created) ? body.created : [],
          errors: Array.isArray(body?.errors) ? body.errors : [],
        };
      },
      this.base.failWithDetail('Failed to create scheduled releases'),
    );
  }

  listPostFollowUps(
    brandId: string,
    sourcePostId?: string,
  ): Promise<IPostFollowUp[]> {
    return this.base.request(
      'listing post follow-ups',
      async (http) => {
        const response = await http.get('/post-follow-ups', {
          params: { brandId, sourcePostId },
        });
        return this.base.unwrapList<IPostFollowUp>(response);
      },
      this.base.failWithDetail('Failed to list post follow-ups'),
    );
  }

  planPostFollowUp(input: Record<string, unknown>): Promise<IPostFollowUp> {
    return this.base.request(
      'planning post follow-up',
      async (http) => {
        const response = await http.post('/post-follow-ups', input);
        return this.base.unwrapObject<IPostFollowUp>(response);
      },
      this.base.failWithDetail('Failed to plan post follow-up'),
    );
  }

  updatePostFollowUp(
    id: string,
    changes: Record<string, unknown>,
  ): Promise<IPostFollowUp> {
    return this.base.request(
      'updating post follow-up',
      async (http) => {
        const response = await http.patch(
          `/post-follow-ups/${encodeURIComponent(id)}`,
          changes,
        );
        return this.base.unwrapObject<IPostFollowUp>(response);
      },
      this.base.failWithDetail('Failed to update post follow-up'),
    );
  }

  approvePostFollowUp(
    id: string,
    reviewFingerprint: string,
  ): Promise<IPostFollowUp> {
    return this.base.request(
      'approving post follow-up',
      async (http) => {
        const response = await http.post(
          `/post-follow-ups/${encodeURIComponent(id)}/approve`,
          { reviewFingerprint },
        );
        return this.base.unwrapObject<IPostFollowUp>(response);
      },
      this.base.failWithDetail('Failed to approve post follow-up'),
    );
  }

  cancelPostFollowUp(id: string): Promise<IPostFollowUp> {
    return this.base.request(
      'cancelling post follow-up',
      async (http) => {
        const response = await http.delete(
          `/post-follow-ups/${encodeURIComponent(id)}`,
        );
        return this.base.unwrapObject<IPostFollowUp>(response);
      },
      this.base.failWithDetail('Failed to cancel post follow-up'),
    );
  }

  getScheduledRelease(releaseId: string): Promise<IReleaseGroup> {
    this.base.logger.debug(`Getting scheduled release: ${releaseId}`);

    return this.base.request(
      'getting scheduled release',
      async (http) => {
        const response = await http.get(
          `/post-groups/${encodeURIComponent(releaseId)}`,
        );
        return withProviderDraftTargets(
          this.base.unwrapResource<IReleaseGroup>(response),
        );
      },
      this.base.failWithDetail('Failed to get scheduled release'),
    );
  }

  updateScheduledRelease(
    releaseId: string,
    changes: Record<string, unknown>,
    targetId?: string,
  ): Promise<IReleaseGroup> {
    this.base.logger.debug('Updating scheduled release', {
      releaseId,
      targetId,
    });

    return this.base.request(
      'updating scheduled release',
      async (http) => {
        const releasePath = `/post-groups/${encodeURIComponent(releaseId)}`;
        const endpoint = targetId
          ? `${releasePath}/targets/${encodeURIComponent(targetId)}`
          : releasePath;
        const response = await http.patch(endpoint, changes);
        return withProviderDraftTargets(
          this.base.unwrapResource<IReleaseGroup>(response),
        );
      },
      this.base.failWithDetail('Failed to update scheduled release'),
    );
  }

  controlScheduledRelease(
    releaseId: string,
    action: ScheduledReleaseControlAction,
    scheduledDate?: string,
  ): Promise<IReleaseGroup> {
    this.base.logger.debug('Controlling scheduled release', {
      action,
      releaseId,
    });

    return this.base.request(
      'controlling scheduled release',
      async (http) => {
        // Lifecycle is PATCH /post-groups/:id { action } (REST collapse).
        const response = await http.patch(
          `/post-groups/${encodeURIComponent(releaseId)}`,
          scheduledDate ? { action, scheduledDate } : { action },
        );
        return withProviderDraftTargets(
          this.base.unwrapResource<IReleaseGroup>(response),
        );
      },
      this.base.failWithDetail('Failed to control scheduled release'),
    );
  }

  listSchedulerCapabilities(
    options: SchedulerCapabilityListOptions = {},
  ): Promise<Array<Record<string, unknown>>> {
    this.base.logger.debug('Listing scheduler capabilities', { options });

    return this.base.request(
      'listing scheduler capabilities',
      async (http) => {
        const response = await http.get('/schedules/channel-capabilities', {
          params: capabilityListParams(options),
        });
        return this.base.unwrapList<Record<string, unknown>>(response);
      },
      this.base.failWithDetail('Failed to list scheduler capabilities'),
    );
  }

  listBrandPublishingReadiness(
    brandId: string,
  ): Promise<IPublishingProviderReadiness[]> {
    this.base.logger.debug('Listing brand publishing readiness', { brandId });

    return this.base.request(
      'listing brand publishing readiness',
      async (http) => {
        const response = await http.get(
          `/credentials/brand/${encodeURIComponent(brandId)}/publishing-readiness`,
        );
        return this.base.unwrapList<IPublishingProviderReadiness>(response);
      },
      this.base.failWithDetail('Failed to list brand publishing readiness'),
    );
  }

  searchInstagramMusic(
    credentialId: string,
    query?: string,
    audioType?: string,
  ): Promise<Array<Record<string, unknown>>> {
    this.base.logger.debug('Searching Instagram music', { credentialId });

    return this.base.request(
      'searching Instagram music',
      async (http) => {
        const response = await http.get(
          `/credentials/${encodeURIComponent(credentialId)}/instagram/audio`,
          {
            params: {
              ...(audioType ? { audioType } : {}),
              ...(query ? { searchQuery: query } : {}),
            },
          },
        );
        return this.base.unwrapList<Record<string, unknown>>(response);
      },
      this.base.failWithDetail('Failed to search Instagram music'),
    );
  }

  getSchedulerCapability(platform: string): Promise<Record<string, unknown>> {
    this.base.logger.debug(`Getting scheduler capability: ${platform}`);

    return this.base.request(
      'getting scheduler capability',
      async (http) => {
        const response = await http.get(
          `/schedules/channel-capabilities/${encodeURIComponent(platform)}`,
        );
        return this.base.unwrapObject<Record<string, unknown>>(response);
      },
      this.base.failWithDetail('Failed to get scheduler capability'),
    );
  }

  validateSchedulerTarget(
    input: ValidateSchedulerTargetInput,
  ): Promise<Record<string, unknown>> {
    this.base.logger.debug('Validating scheduler target', {
      platform: input.platform,
    });

    return this.base.request(
      'validating scheduler target',
      async (http) => {
        const response = await http.post(
          '/schedules/channel-capabilities/validate',
          input,
        );
        return this.base.unwrapObject<Record<string, unknown>>(response);
      },
      this.base.failWithDetail('Failed to validate scheduler target'),
    );
  }
}

function capabilityListParams(
  options: SchedulerCapabilityListOptions,
): Record<string, boolean> {
  const params: Record<string, boolean> = {};
  if (typeof options.includeHidden === 'boolean') {
    params.includeHidden = options.includeHidden;
  }
  if (typeof options.includePlanned === 'boolean') {
    params.includePlanned = options.includePlanned;
  }
  return params;
}
