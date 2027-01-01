import { randomUUID } from 'node:crypto';
import type {
  OrganizationOption,
  OrganizationOptionBrand,
} from '@genfeedai/contracts/interfaces';
import type { SharedLookup } from '@mcp/shared/utils/shared-lookup.util';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import type { AxiosResponse } from 'axios';
import type { BaseApiClient } from './base-api-client';
import type {
  ApiError,
  ChatTurnReceipt,
  CreateTurboRunParams,
  JsonApiResource,
  ListTurboRunsParams,
  PersonaResponse,
} from './client.types';

export const JOB_STATUS_TIMEOUT_MESSAGE =
  'The status of this job did not come back in time. The job is still on record and has not been cancelled: check it again in a moment, or find it in the Library. Do not start it again.';

/**
 * Account-scoped reads and content-batch orchestration: personas,
 * batches, job status, and agent chat threads.
 */
export class WorkspaceClient {
  constructor(
    private readonly base: BaseApiClient,
    /** Shared across requests: concurrent calls on one connection ask once. */
    private readonly organizationLists?: SharedLookup<OrganizationOption[]>,
    private readonly threadOrganizations?: SharedLookup<string>,
  ) {}

  /**
   * Every organization the token's user has an active membership in, with the
   * one this token is bound to flagged `isActive`. Cross-org read — the same
   * `?mine=true` list the web organization switcher uses.
   */
  listOrganizations(): Promise<OrganizationOption[]> {
    const load = () => this.loadOrganizations();
    return this.organizationLists
      ? this.organizationLists.get(this.base.lookupKey(), load)
      : load();
  }

  private loadOrganizations(): Promise<OrganizationOption[]> {
    return this.base.requestWithSafeFailure(
      'listing organizations',
      async (http) => {
        const response = await http.get('/organizations', {
          params: { mine: true },
        });
        const data = response.data?.data ?? response.data;
        if (!Array.isArray(data))
          throw new Error('Expected an organization list');
        return data as OrganizationOption[];
      },
      (status) => {
        switch (status) {
          case 401:
            return 'Reconnect Genfeed to load your organizations.';
          case 403:
            return 'This connection cannot list organizations. Reconnect Genfeed and check your organization access.';
          case 429:
            return 'Organization lookup rate limit reached.';
          default:
            return 'Could not load your organizations. Try get_context(action=organizations) again before retrying the tool.';
        }
      },
    );
  }

  /** Whether the user let this connection move between organizations. */
  canSwitchOrganizations(): Promise<boolean> {
    return this.base.request(
      'checking organization switching',
      async (http) => {
        const response = await http.get('/auth/whoami');
        return response.data?.data?.canSwitchOrganizations === true;
      },
      this.base.failWith('Failed to read the connection'),
    );
  }

  /** Brands the caller can see in the organization this connection is in. */
  listBrands(): Promise<OrganizationOptionBrand[]> {
    return this.base.request(
      'listing brands',
      async (http) => {
        const response = await http.get('/brands');
        return this.base
          .unwrapList<JsonApiResource>(response)
          .map((brand) => ({
            id: brand.id || String(brand.attributes?.id || ''),
            label: String(brand.attributes?.label || 'Brand'),
          }))
          .filter((brand) => brand.id);
      },
      this.base.failWith('Failed to list brands'),
    );
  }

  listPersonas(
    params: { status?: string; limit?: number; offset?: number } = {},
  ): Promise<PersonaResponse[]> {
    return this.base.request(
      'listing personas',
      async (http) => {
        const response = await http.get('/personas', {
          params: {
            'filter[status]': params.status,
            'page[limit]': params.limit || 10,
            'page[offset]': params.offset || 0,
          },
        });

        return (
          response.data?.data?.map((persona: JsonApiResource) => ({
            id: persona.id || String(persona.attributes?.id || ''),
            name: String(persona.attributes?.name || 'Unnamed'),
            status: persona.attributes?.status
              ? String(persona.attributes.status)
              : undefined,
            ...(persona.attributes || {}),
          })) || []
        );
      },
      this.base.failWith('Failed to list personas'),
      { debugArguments: params },
    );
  }

  createTurboRun(
    params: CreateTurboRunParams,
  ): Promise<Record<string, unknown>> {
    return this.base.request(
      'creating batch',
      async (http) => {
        const response = await http.post('/turbo-runs', {
          data: {
            attributes: params,
            type: 'turbo-runs',
          },
        });

        return this.base.unwrapAttributes(response);
      },
      this.base.failWithDetail('Failed to create batch'),
      { debugArguments: params },
    );
  }

  listTurboRuns(
    params: ListTurboRunsParams = {},
  ): Promise<Array<Record<string, unknown>>> {
    return this.base.request(
      'listing batches',
      async (http) => {
        const response = await http.get('/turbo-runs', {
          params: {
            'filter[turboRunId]': params.turboRunId,
            'filter[status]': params.status,
            'page[limit]': params.limit || 20,
            'page[offset]': params.offset || 0,
          },
        });

        if (!Array.isArray(response.data?.data)) {
          return [];
        }

        return response.data.data.map((item: JsonApiResource) => ({
          id: item.id || String(item.attributes?.id || ''),
          ...(item.attributes || {}),
        }));
      },
      this.base.failWith('Failed to list batches'),
      { debugArguments: params },
    );
  }

  getJobStatus(jobId: string): Promise<Record<string, unknown>> {
    return this.base.request(
      'getting job status',
      async (http) => {
        let response: AxiosResponse | undefined;
        try {
          response = await http.get(
            `/ingredients/batch?ids=${encodeURIComponent(jobId)}`,
          );
        } catch (error: unknown) {
          if ((error as ApiError).response?.status !== 404) throw error;
        }
        const collection = response?.data?.data;
        const row = Array.isArray(collection) ? collection[0] : collection;
        if (!row || typeof row !== 'object') {
          const approval = await http.get(
            `/mcp-approvals/${encodeURIComponent(jobId)}/status`,
          );
          return { id: jobId, ...this.base.unwrapAttributes(approval) };
        }
        const record = row as Record<string, unknown>;
        if (record.id !== jobId) {
          throw new Error(`Job ${jobId} was not found`);
        }
        const rawAttributes = record.attributes;
        const attributes =
          rawAttributes &&
          typeof rawAttributes === 'object' &&
          !Array.isArray(rawAttributes)
            ? (rawAttributes as Record<string, unknown>)
            : record;
        const id = String(record.id ?? jobId) || jobId;
        const url =
          (typeof attributes.cdnUrl === 'string' && attributes.cdnUrl) ||
          (typeof attributes.url === 'string' && attributes.url) ||
          undefined;
        // Video (and other long-running) generations report progress on the
        // ingredient; surface it under the stable `progress`/`stage` names.
        const progress =
          typeof attributes.generationProgress === 'number'
            ? attributes.generationProgress
            : undefined;
        const stage =
          typeof attributes.generationStage === 'string'
            ? attributes.generationStage
            : undefined;
        return {
          id,
          ...attributes,
          ...(progress !== undefined ? { progress } : {}),
          ...(stage ? { stage } : {}),
          ...(url ? { url } : {}),
        };
      },
      (error) => {
        // A status read that runs out of time says nothing about the job: it
        // is still on record and keeps running, so the caller checks again
        // instead of starting the generation over.
        if (this.base.isTimeout(error))
          throw new McpUpstreamError(JOB_STATUS_TIMEOUT_MESSAGE, {});
        return this.base.failWithDetail('Failed to get job status')(error);
      },
    );
  }

  createChat(brandId?: string): Promise<Record<string, unknown>> {
    return this.base.request(
      'creating chat',
      async (http) =>
        this.base.unwrapObject(
          await http.post('/agent/threads', {
            ...(brandId ? { brandId } : {}),
            source: 'mcp',
          }),
        ),
      this.base.failWith('Failed to create chat'),
    );
  }

  getThreadOrganizationId(threadId: string): Promise<string> {
    const load = () => this.loadThreadOrganizationId(threadId);
    return this.threadOrganizations
      ? this.threadOrganizations.get(
          `${this.base.lookupKey()}:${threadId}`,
          load,
        )
      : load();
  }

  private loadThreadOrganizationId(threadId: string): Promise<string> {
    return this.base.request(
      'reading the thread of a local turn',
      async (http) => {
        const { organizationId } = this.base.unwrapAttributes(
          await http.get(`/agent/threads/${encodeURIComponent(threadId)}`),
        );
        if (typeof organizationId !== 'string' || !organizationId) {
          throw new Error('The thread names no organization');
        }
        return organizationId;
      },
      this.base.failWith(
        'This conversation could not be opened in its organization, so nothing ran.',
      ),
    );
  }

  /** Starts the agent's turn. A repeated `requestId` returns the same run. */
  sendChatMessage(
    threadId: string,
    message: string,
    requestId: string = randomUUID(),
  ): Promise<ChatTurnReceipt> {
    return this.base.request(
      'sending chat message',
      async (http) => {
        const turn = this.base.unwrapObject(
          await http.post(
            `/agent/threads/${encodeURIComponent(threadId)}/turns`,
            {
              clientRequestId: requestId,
              content: message,
              // A person approves in Genfeed; the turn never skips the step.
              hostSupportsApproval: true,
            },
          ),
        );
        if (typeof turn.executionId !== 'string') {
          throw new Error('The turn names no run');
        }
        return {
          requestId,
          runId: turn.executionId,
          status: 'queued',
          threadId,
        };
      },
      this.base.failWithDetail('Failed to send chat message'),
    );
  }

  getChatReply(
    threadId: string,
    runId: string,
  ): Promise<Record<string, unknown>> {
    return this.base.request(
      'reading a chat reply',
      async (http) =>
        this.base.unwrapObject(
          await http.get(
            `/agent/threads/${encodeURIComponent(threadId)}/turns/${encodeURIComponent(runId)}`,
          ),
        ),
      this.base.failWithDetail('Failed to read the chat reply'),
    );
  }
}
