import { MAX_PAGE_SIZE } from '@genfeedai/contracts/constants';
import {
  axiosResponse,
  collectionDocument,
  installMockHttp,
  type MockHttpInstance,
  resourceDocument,
} from '@services/__mocks__/http.mock';
import {
  AgentStrategiesService,
  AgentStrategy,
} from '@services/automation/agent-strategies.service';

import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('AgentStrategiesService', () => {
  const strategyId = 'strategy_1';
  let service: AgentStrategiesService;
  let http: MockHttpInstance;

  beforeEach(() => {
    vi.clearAllMocks();
    service = new AgentStrategiesService('strategies-token');
    http = installMockHttp(service);
  });

  it('getInstance caches per token', () => {
    const first = AgentStrategiesService.getInstance('tok');
    expect(AgentStrategiesService.getInstance('tok')).toBe(first);
  });

  it('list without a page walks every server page with the filters', async () => {
    http.get.mockResolvedValue(
      axiosResponse(collectionDocument([{ id: strategyId, label: 'S' }])),
    );

    const result = await service.list({ agentType: 'growth', isActive: true });

    expect(http.get).toHaveBeenCalledWith('', {
      params: {
        agentType: 'growth',
        isActive: true,
        limit: MAX_PAGE_SIZE,
        page: 1,
      },
      signal: undefined,
    });
    expect(result[0]).toBeInstanceOf(AgentStrategy);
  });

  it('list with a page requests just that server page', async () => {
    http.get.mockResolvedValue(
      axiosResponse(collectionDocument([{ id: strategyId, label: 'S' }])),
    );

    const result = await service.list({
      agentType: 'growth',
      limit: 15,
      page: 2,
    });

    expect(http.get).toHaveBeenCalledTimes(1);
    expect(http.get).toHaveBeenCalledWith('', {
      params: { agentType: 'growth', limit: 15, page: 2 },
      signal: undefined,
    });
    expect(result[0]).toBeInstanceOf(AgentStrategy);
  });

  it('getById fetches one strategy', async () => {
    http.get.mockResolvedValue(
      axiosResponse(resourceDocument({ label: 'S' }, { id: strategyId })),
    );

    const result = await service.getById(strategyId);

    expect(http.get).toHaveBeenCalledWith(`/${strategyId}`, {
      params: {},
      signal: undefined,
    });
    expect(result.id).toBe(strategyId);
  });

  it('exposes no auto-publish confidence threshold on a strategy', async () => {
    http.get.mockResolvedValue(
      axiosResponse(resourceDocument({ label: 'S' }, { id: strategyId })),
    );

    const result = await service.getById(strategyId);

    expect(Object.keys(result)).toContain('label');
    expect(Object.keys(result)).not.toContain('autoPublishConfidenceThreshold');
  });

  it('create POSTs the strategy input', async () => {
    http.post.mockResolvedValue(
      axiosResponse(resourceDocument({ label: 'New' }, { id: 'strategy_new' })),
    );

    const result = await service.create({ label: 'New' });

    expect(http.post).toHaveBeenCalledWith('', { label: 'New' });
    expect(result.id).toBe('strategy_new');
  });

  it('update PATCHes the strategy', async () => {
    http.patch.mockResolvedValue(
      axiosResponse(resourceDocument({ label: 'Edit' }, { id: strategyId })),
    );

    const updated = await service.update(strategyId, { postsPerWeek: 3 });
    expect(updated).toMatchObject({ id: strategyId, label: 'Edit' });

    expect(http.patch).toHaveBeenCalledWith(`/${strategyId}`, {
      postsPerWeek: 3,
    });
  });

  it('setActive PATCHes the isActive flag', async () => {
    http.patch.mockResolvedValue(
      axiosResponse(resourceDocument({ isActive: false }, { id: strategyId })),
    );

    await service.setActive(strategyId, false);

    expect(http.patch).toHaveBeenCalledWith(`/${strategyId}`, {
      isActive: false,
    });
  });

  it.each([
    ['runNow', 'run-now'],
    ['planNow', 'plan-now'],
  ] as const)('%s POSTs to /%s', async (method, path) => {
    http.post.mockResolvedValue(axiosResponse({ message: 'queued' }));

    const result = await service[method](strategyId);

    expect(http.post).toHaveBeenCalledWith(`/${strategyId}/${path}`);
    expect(result).toEqual({ message: 'queued' });
  });

  it('runWorkflow POSTs overrides to /run-workflow', async () => {
    const payload = {
      executionId: 'exec-1',
      filledInputs: { topic: 'Launch' },
      missingRequiredKeys: [],
      status: 'running',
      workflowId: 'wf-1',
      workflowLabel: 'Founder X Post',
    };
    http.post.mockResolvedValue(axiosResponse(payload));

    const result = await service.runWorkflow(strategyId, { topic: 'Launch' });

    expect(http.post).toHaveBeenCalledWith(`/${strategyId}/run-workflow`, {
      topic: 'Launch',
    });
    expect(result).toEqual(payload);
  });

  it('getWorkflowBinding GETs /workflow-binding', async () => {
    const binding = {
      inputs: [],
      missingRequiredKeys: [],
      preferredWorkflowId: null,
      preferredWorkflowTemplateId: 'founder-x-post',
      templateDescription: null,
      workflowId: null,
      workflowLabel: null,
    };
    http.get.mockResolvedValue(axiosResponse(binding));

    const result = await service.getWorkflowBinding(strategyId);

    expect(http.get).toHaveBeenCalledWith(`/${strategyId}/workflow-binding`);
    expect(result).toEqual(binding);
  });

  it('listOpportunities returns one deserialized page with its own totals', async () => {
    const controller = new AbortController();
    http.get.mockResolvedValue(
      axiosResponse(
        collectionDocument([{ id: 'opp_16', topic: 'AI' }], {
          pagination: { limit: 15, page: 2, pages: 3, total: 40 },
          type: 'agent-strategy-opportunity',
        }),
      ),
    );

    const result = await service.listOpportunities(
      strategyId,
      { limit: 15, page: 2 },
      controller.signal,
    );

    expect(http.get).toHaveBeenCalledWith(`/${strategyId}/opportunities`, {
      params: { limit: 15, page: 2 },
      signal: controller.signal,
    });
    expect(result).toMatchObject({
      items: [expect.objectContaining({ id: 'opp_16', topic: 'AI' })],
      page: 2,
      pageSize: 15,
      total: 40,
      totalPages: 3,
    });
  });

  it('listOpportunities returns response metadata without an explicit page', async () => {
    http.get.mockResolvedValue(
      axiosResponse(
        collectionDocument([{ id: 'opp_1' }], {
          pagination: { limit: 20, page: 1, pages: 1, total: 1 },
        }),
      ),
    );

    const result = await service.listOpportunities(strategyId);

    expect(result).toMatchObject({
      items: [expect.objectContaining({ id: 'opp_1' })],
      total: 1,
      totalPages: 1,
    });
  });

  it('listReports GETs one page of the report history', async () => {
    const reports = [{ id: 'report_1', reportType: 'daily' }];
    http.get.mockResolvedValue(axiosResponse({ data: reports }));

    const result = await service.listReports(strategyId, { limit: 20 });

    expect(http.get).toHaveBeenCalledWith(`/${strategyId}/reports`, {
      params: { limit: 20 },
    });
    expect(result).toEqual(reports);
  });

  it('getPerformanceSnapshot GETs the snapshot', async () => {
    const snapshot = { creditsSpent: 12, publishedCount: 3 };
    http.get.mockResolvedValue(axiosResponse(snapshot));

    const result = await service.getPerformanceSnapshot(strategyId);

    expect(http.get).toHaveBeenCalledWith(
      `/${strategyId}/performance-snapshot`,
    );
    expect(result).toEqual(snapshot);
  });

  it('reportNow POSTs to the report-now action', async () => {
    const report = { id: 'report_2', reportType: 'weekly' };
    http.post.mockResolvedValue(axiosResponse(report));

    const result = await service.reportNow(strategyId);

    expect(http.post).toHaveBeenCalledWith(`/${strategyId}/report-now`);
    expect(result).toEqual(report);
  });
});
