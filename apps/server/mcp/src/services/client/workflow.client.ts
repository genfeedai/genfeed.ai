import { isSavedWorkflowId, type McpWorkflowEffect } from '@genfeedai/actions';
import type { WorkflowTemplateEstimate } from '@genfeedai/contracts/constants/workflow-template-summary.constant';
import {
  workflowReviewAssetIds,
  workflowReviewCosts,
} from '@mcp/services/mcp-workflow-review.util';
import type {
  SystemWorkflowCatalogEntry,
  SystemWorkflowCatalogListParams,
  SystemWorkflowInstallParams,
  WorkflowCreateParams,
  WorkflowListParams,
  WorkflowResponse,
  WorkflowReviewDecision,
  WorkflowRunListParams,
  WorkflowRunResponse,
  WorkflowScheduleParams,
  WorkflowScheduleResponse,
  WorkflowTemplate,
} from '@mcp/shared/interfaces/workflow.interface';
import type { BaseApiClient } from './base-api-client';
import { CONTENT_STATUS, type JsonApiResource } from './client.types';

function readObjectLikeOrEmpty(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function resourceId(resource: JsonApiResource | undefined): string {
  const attrs = readObjectLikeOrEmpty(resource?.attributes);
  return String(resource?.id ?? attrs.id ?? '');
}

/** Anything that is not a saved workflow id is a catalog key. */
export function isCatalogKey(id: string): boolean {
  return !isSavedWorkflowId(id);
}

function readWorkflowEffect(value: unknown): McpWorkflowEffect {
  return value === 'internal' || value === 'external' ? value : 'unknown';
}

function mapWorkflowTemplate(value: unknown): WorkflowTemplate {
  const template = readObjectLikeOrEmpty(value);
  const estimate = readObjectLikeOrEmpty(template.estimate);
  return {
    category: asString(template.category) ?? 'general',
    description: asString(template.description) ?? 'No description available',
    effect: readWorkflowEffect(template.effect),
    estimate: {
      credits: asNumber(estimate.credits) ?? null,
      ...(asNumber(estimate.oneVariationCredits) !== undefined
        ? { oneVariationCredits: asNumber(estimate.oneVariationCredits) }
        : {}),
      status:
        (asString(estimate.status) as WorkflowTemplateEstimate['status']) ??
        'unavailable',
      unpricedNodeIds: asArray(estimate.unpricedNodeIds).filter(
        (id): id is string => typeof id === 'string',
      ),
    },
    id: asString(template.key) ?? asString(template.id) ?? '',
    inputs: asArray(template.inputs) as WorkflowTemplate['inputs'],
    // Unread means yes, never understated.
    isDestructive: template.isDestructive !== false,
    isOpenWorld: template.isOpenWorld !== false,
    name: asString(template.name) ?? 'Untitled template',
    outputs: asArray(template.outputs).filter(
      (name): name is string => typeof name === 'string',
    ),
    variations: asNumber(template.variations) ?? 1,
  };
}

function mapWorkflowResource(
  resource: JsonApiResource | undefined,
): WorkflowResponse {
  const attrs = readObjectLikeOrEmpty(resource?.attributes);
  const nodes = asArray(attrs.nodes);
  const edges = asArray(attrs.edges);
  const status = asString(attrs.status) ?? CONTENT_STATUS.DRAFT;

  return {
    createdAt: asString(attrs.createdAt) ?? new Date().toISOString(),
    description: asString(attrs.description),
    edgeCount: edges.length,
    id: resourceId(resource),
    inputVariables: asArray(attrs.inputVariables) as Array<
      Record<string, unknown>
    >,
    isScheduleEnabled:
      typeof attrs.isScheduleEnabled === 'boolean'
        ? attrs.isScheduleEnabled
        : undefined,
    lastRunAt: asString(attrs.lastRunAt) ?? asString(attrs.lastExecutedAt),
    lifecycle: asString(attrs.lifecycle),
    metadata: readObjectLikeOrEmpty(attrs.metadata),
    name: asString(attrs.name) ?? asString(attrs.label) ?? 'Untitled workflow',
    nextRunAt: asString(attrs.nextRunAt),
    nodeCount: nodes.length,
    schedule: asString(attrs.schedule),
    status: status as WorkflowResponse['status'],
    timezone: asString(attrs.timezone),
    updatedAt: asString(attrs.updatedAt),
    version: asNumber(attrs.version),
    versionId: asString(attrs.versionId),
  };
}

function mapSystemWorkflowCatalogEntry(
  entry: Record<string, unknown>,
): SystemWorkflowCatalogEntry {
  return {
    canonicalId: asString(entry.canonicalId) ?? '',
    category: asString(entry.category),
    description: asString(entry.description),
    family: asString(entry.family) ?? 'product',
    installable: entry.installable !== false,
    installed: entry.installed === true,
    installedWorkflowId: asString(entry.installedWorkflowId),
    isScheduleEnabled:
      typeof entry.isScheduleEnabled === 'boolean'
        ? entry.isScheduleEnabled
        : undefined,
    label: asString(entry.label) ?? asString(entry.canonicalId) ?? 'Untitled',
    schedule: asString(entry.schedule),
    timezone: asString(entry.timezone),
    version: asNumber(entry.version),
  };
}

function mapWorkflowRunResource(
  resource: JsonApiResource | undefined,
): WorkflowRunResponse {
  const attrs = readObjectLikeOrEmpty(resource?.attributes);

  return {
    completedAt: asString(attrs.completedAt),
    createdAt: asString(attrs.createdAt),
    durationMs: asNumber(attrs.durationMs),
    error: asString(attrs.error),
    id: resourceId(resource),
    metadata: readObjectLikeOrEmpty(attrs.metadata),
    nodeResults: asArray(attrs.nodeResults),
    organizationId: asString(attrs.organizationId),
    ...(readObjectLikeOrEmpty(attrs.metadata).pendingApproval
      ? { reviewCosts: workflowReviewCosts(attrs) }
      : {}),
    progress: asNumber(attrs.progress),
    startedAt: asString(attrs.startedAt),
    status: asString(attrs.status),
    trigger: asString(attrs.trigger),
    updatedAt: asString(attrs.updatedAt),
    workflowId: asString(attrs.workflowId),
  };
}

const VIDEO_CATEGORY = /^(?:VIDEO|AVATAR)/i;
const AUDIO_CATEGORY = /^(?:VOICE|MUSIC|AUDIO)/i;

function mapReviewAssets(
  value: unknown,
): NonNullable<WorkflowRunResponse['reviewAssets']> {
  return Object.fromEntries(
    asArray(value).flatMap((row) => {
      const resource = readObjectLikeOrEmpty(row) as JsonApiResource;
      const attrs = readObjectLikeOrEmpty(resource.attributes);
      const url = asString(attrs.cdnUrl);
      if (!url) return [];
      const category = asString(attrs.category) ?? '';
      const kind = VIDEO_CATEGORY.test(category)
        ? 'video'
        : AUDIO_CATEGORY.test(category)
          ? 'audio'
          : 'image';
      return [[resourceId(resource), { kind, url }]];
    }),
  );
}

/** Workflow authoring, execution, and template discovery. */
export class WorkflowClient {
  constructor(private readonly base: BaseApiClient) {}

  createWorkflow(params: WorkflowCreateParams): Promise<WorkflowResponse> {
    this.base.logger.debug('Creating workflow', { params });

    return this.base.request(
      'creating workflow',
      async (http) => {
        const response = await http.post('/workflows', {
          data: {
            attributes: {
              description: params.description,
              edges: params.edges,
              inputVariables: params.inputVariables,
              name: params.name,
              nodes: params.nodes,
              schedule: params.schedule,
              templateId: params.templateId,
            },
            type: 'workflows',
          },
        });

        const workflow = response.data?.data ?? {};
        return {
          createdAt:
            workflow?.attributes?.createdAt || new Date().toISOString(),
          description: workflow?.attributes?.description || params.description,
          id: workflow?.id || workflow?.attributes?.id,
          lastRunAt: workflow?.attributes?.lastRunAt,
          name: workflow?.attributes?.name || params.name,
          nextRunAt: workflow?.attributes?.nextRunAt,
          nodeCount: Array.isArray(workflow?.attributes?.nodes)
            ? workflow.attributes.nodes.length
            : 0,
          status: workflow?.attributes?.status || CONTENT_STATUS.DRAFT,
          updatedAt: workflow?.attributes?.updatedAt,
          version: workflow?.attributes?.version,
          versionId: workflow?.attributes?.versionId,
        };
      },
      this.base.failWithDetail('Failed to create workflow'),
    );
  }

  getWorkflowStatus(workflowId: string): Promise<WorkflowResponse> {
    this.base.logger.debug(`Getting workflow status for ID: ${workflowId}`);

    return this.base.request(
      'getting workflow status',
      async (http) => {
        const response = await http.get(`/workflows/${workflowId}`);
        const workflow = response.data?.data;

        return mapWorkflowResource(workflow);
      },
      this.base.failWith('Failed to get workflow status'),
    );
  }

  inspectWorkflow(workflowId: string): Promise<WorkflowResponse> {
    this.base.logger.debug(`Inspecting workflow ID: ${workflowId}`);

    return this.base.request(
      'inspecting workflow',
      async (http) => {
        const response = await http.get(
          `/workflows/${encodeURIComponent(workflowId)}`,
        );
        return mapWorkflowResource(
          this.base.unwrapData<JsonApiResource>(response),
        );
      },
      this.base.failWithDetail('Failed to inspect workflow'),
    );
  }

  /**
   * Reads one catalog workflow by its key: inputs, outputs and the price of
   * one run, without creating a copy. A saved workflow id is not a catalog key.
   */
  inspectWorkflowTemplate(templateKey: string): Promise<WorkflowTemplate> {
    this.base.logger.debug(`Inspecting workflow template: ${templateKey}`);

    return this.base.request(
      'inspecting workflow template',
      async (http) => {
        const response = await http.get(
          `/workflows/template-summaries/${encodeURIComponent(templateKey)}`,
        );
        return mapWorkflowTemplate(response.data?.data);
      },
      this.base.failWithDetail('Failed to inspect workflow template'),
    );
  }

  duplicateWorkflow(workflowId: string): Promise<WorkflowResponse> {
    this.base.logger.debug(`Duplicating workflow ID: ${workflowId}`);

    return this.base.request(
      'duplicating workflow',
      async (http) => {
        const response = await http.post('/workflows', {
          sourceWorkflowId: workflowId,
        });
        return mapWorkflowResource(
          this.base.unwrapData<JsonApiResource>(response),
        );
      },
      this.base.failWithDetail('Failed to duplicate workflow'),
    );
  }

  setWorkflowSchedule(
    workflowId: string,
    params: WorkflowScheduleParams,
  ): Promise<WorkflowScheduleResponse> {
    this.base.logger.debug(`Updating workflow schedule for ID: ${workflowId}`, {
      params,
    });

    return this.base.request(
      'updating workflow schedule',
      async (http) => {
        if (params.enabled !== false && !params.schedule) {
          throw new Error('schedule is required when enabling a workflow');
        }

        const response = await http.patch(
          `/workflows/${encodeURIComponent(workflowId)}`,
          params.enabled === false && !params.schedule
            ? {
                isScheduleEnabled: false,
                schedule: null,
              }
            : {
                isScheduleEnabled: params.enabled,
                schedule: params.schedule,
                timezone: params.timezone ?? 'UTC',
              },
        );
        const workflow = mapWorkflowResource(
          this.base.unwrapData<JsonApiResource>(response),
        );
        return {
          enabled: workflow.isScheduleEnabled ?? params.enabled,
          id: workflow.id || workflowId,
          schedule: workflow.schedule,
          timezone: workflow.timezone,
        };
      },
      this.base.failWithDetail('Failed to update workflow schedule'),
    );
  }

  listWorkflows(params: WorkflowListParams = {}): Promise<WorkflowResponse[]> {
    this.base.logger.debug('Listing workflows', { params });

    return this.base.request(
      'listing workflows',
      async (http) => {
        const queryParams: Record<string, string | number> = {
          'page[limit]': params.limit || 10,
          'page[offset]': params.offset || 0,
        };

        if (params.status) {
          queryParams['filter[status]'] = params.status;
        }

        const response = await http.get('/workflows', {
          params: queryParams,
        });

        return (
          response.data?.data?.map((workflow: JsonApiResource) =>
            mapWorkflowResource(workflow),
          ) || []
        );
      },
      this.base.failWith('Failed to list workflows'),
    );
  }

  listWorkflowRuns(
    params: WorkflowRunListParams = {},
  ): Promise<WorkflowRunResponse[]> {
    this.base.logger.debug('Listing workflow runs', { params });

    return this.base.request(
      'listing workflow runs',
      async (http) => {
        const queryParams: Record<string, string | number> = {
          limit: params.limit ?? 20,
          offset: params.offset ?? 0,
        };

        if (params.workflowId) queryParams.workflowId = params.workflowId;
        if (params.status) queryParams.status = params.status;
        if (params.trigger) queryParams.trigger = params.trigger;

        const response = await http.get('/workflow-executions', {
          params: queryParams,
        });

        return this.base
          .unwrapList<JsonApiResource>(response)
          .map(mapWorkflowRunResource);
      },
      this.base.failWithDetail('Failed to list workflow runs'),
    );
  }

  /** Call only with a person's verified answer: the API trusts it as theirs. */
  submitWorkflowReview(
    workflowId: string,
    runId: string,
    decision: WorkflowReviewDecision,
  ) {
    return this.base.request(
      'answering workflow review',
      async (http) => {
        const response = await http.post(
          `/workflows/${encodeURIComponent(workflowId)}/executions/${encodeURIComponent(runId)}/approve`,
          decision,
          {
            headers: this.base.workflowReviewProofHeaders(
              runId,
              decision.nodeId,
              decision.approved,
            ),
          },
        );
        return this.base.unwrapData<{
          executionId: string;
          nodeId: string;
          status: 'approved' | 'rejected';
        }>(response);
      },
      this.base.failWithDetail('Failed to answer workflow review'),
    );
  }

  getWorkflowRun(runId: string): Promise<WorkflowRunResponse> {
    this.base.logger.debug(`Getting workflow run ID: ${runId}`);

    return this.base.request(
      'getting workflow run',
      async (http) => {
        const response = await http.get(
          `/workflow-executions/${encodeURIComponent(runId)}`,
        );
        const resource = this.base.unwrapData<JsonApiResource>(response);
        const run = mapWorkflowRunResource(resource);
        const assetIds = workflowReviewAssetIds(run);
        if (assetIds.length) {
          // An asset that cannot be read stays out, and the review then
          // cannot be answered without seeing it.
          const assets = await http
            .get(
              `/ingredients/batch?ids=${encodeURIComponent(assetIds.join(','))}`,
            )
            .catch(() => undefined);
          run.reviewAssets = mapReviewAssets(assets?.data?.data);
        }
        const inputValues = readObjectLikeOrEmpty(
          readObjectLikeOrEmpty(resource?.attributes).inputValues,
        );
        // A run over a list also reports each item, so a client can tell how
        // many are done while it runs.
        if (typeof inputValues.itemInputKey === 'string') {
          const batch = await http.get(
            `/workflow-executions/${encodeURIComponent(runId)}/batch-results`,
          );
          return { ...run, batch: batch.data?.data };
        }
        // A run of a workflow with variation branches reports each branch with
        // its Library asset id; a workflow without them answers 404.
        if (!run.workflowId) return run;
        const variations = await http
          .get(
            `/workflows/${encodeURIComponent(run.workflowId)}/executions/${encodeURIComponent(runId)}/variations`,
          )
          .catch(() => undefined);
        return variations?.data?.data
          ? { ...run, variations: variations.data.data }
          : run;
      },
      this.base.failWithDetail('Failed to get workflow run'),
    );
  }

  /**
   * Lists the code-owned system workflow catalog. Same collection resource as
   * workflows — the catalog is a query filter, not a parallel path (#2176).
   */
  listSystemWorkflowCatalog(
    params: SystemWorkflowCatalogListParams = {},
  ): Promise<SystemWorkflowCatalogEntry[]> {
    this.base.logger.debug('Listing system workflow catalog', { params });

    return this.base.request(
      'listing system workflow catalog',
      async (http) => {
        const response = await http.get('/workflows', {
          params: { source: 'system-catalog' },
        });

        const entries = asArray(response.data?.data).map((entry) =>
          mapSystemWorkflowCatalogEntry(readObjectLikeOrEmpty(entry)),
        );

        return entries
          .filter((entry) => params.includeNonInstallable || entry.installable)
          .filter((entry) => !params.family || entry.family === params.family)
          .filter((entry) => !params.installedOnly || entry.installed);
      },
      this.base.failWithDetail('Failed to list system workflow catalog'),
    );
  }

  /**
   * Installs one catalog entry as an editable org-owned workflow. The API is
   * idempotent, so a repeat install returns the existing workflow.
   */
  installSystemWorkflow(
    params: SystemWorkflowInstallParams,
  ): Promise<WorkflowResponse> {
    this.base.logger.debug('Installing system workflow', { params });

    return this.base.request(
      'installing system workflow',
      async (http) => {
        const response = await http.post('/workflows', {
          brandId: params.brandId,
          sourceType: 'system-catalog',
          templateId: params.canonicalId,
        });
        return mapWorkflowResource(
          this.base.unwrapData<JsonApiResource>(response),
        );
      },
      this.base.failWithDetail('Failed to install system workflow'),
    );
  }

  /** The catalog, or the workflows that match a deliverable such as "youtube thumbnail". */
  listWorkflowTemplates(query?: string): Promise<WorkflowTemplate[]> {
    this.base.logger.debug('Listing workflow templates', { query });

    return this.base.request(
      'listing workflow templates',
      async (http) => {
        const response = query
          ? await http.get('/workflows/template-summaries', {
              params: { query },
            })
          : await http.get('/workflows/template-summaries');

        return asArray(response.data?.data).map(mapWorkflowTemplate);
      },
      this.base.failWith('Failed to list workflow templates'),
    );
  }
}
