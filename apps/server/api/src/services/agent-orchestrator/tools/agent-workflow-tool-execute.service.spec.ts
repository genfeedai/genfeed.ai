import { YOUTUBE_LONG_FORM_WORKFLOW_ID } from '@api/collections/workflows/services/youtube-long-form-workflow.constants';
import { NotFoundException } from '@api/exceptions/not-found.exception';
import type { ToolExecutionContext } from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentWorkflowToolExecuteService } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-execute.service';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { BadRequestException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';

describe('AgentWorkflowToolExecuteService setWorkflowSchedule', () => {
  const workflowsService = {
    findOne: vi.fn(),
  };
  const workflowSchedulerService = {
    updateSchedule: vi.fn(),
  };
  const ctx = {
    organizationId: 'org-1',
    userId: 'user-1',
  } as ToolExecutionContext;

  let handler: AgentWorkflowToolExecuteService;

  beforeEach(() => {
    vi.clearAllMocks();
    workflowsService.findOne.mockResolvedValue({
      id: 'workflow-1',
      isScheduleEnabled: false,
      schedule: null,
      timezone: 'UTC',
    });

    handler = new AgentWorkflowToolExecuteService(
      workflowsService as never,
      {} as never,
      workflowSchedulerService as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  });

  it('persists an enabled schedule and registers the workflow scheduler', async () => {
    workflowSchedulerService.updateSchedule.mockResolvedValue({
      id: 'workflow-1',
      isScheduleEnabled: true,
      schedule: '0 9 * * 1-5',
      timezone: 'Europe/Malta',
    });

    const result = await handler.setWorkflowSchedule(
      {
        enabled: true,
        schedule: '0 9 * * 1-5',
        timezone: 'Europe/Malta',
        workflowId: 'workflow-1',
      },
      ctx,
    );

    expect(workflowsService.findOne).toHaveBeenCalledWith({
      id: 'workflow-1',
      isDeleted: false,
      organizationId: 'org-1',
    });
    expect(workflowSchedulerService.updateSchedule).toHaveBeenCalledWith(
      'workflow-1',
      'org-1',
      '0 9 * * 1-5',
      'Europe/Malta',
      true,
      undefined,
    );
    expect(result).toEqual({
      creditsUsed: 0,
      data: {
        enabled: true,
        schedule: '0 9 * * 1-5',
        timezone: 'Europe/Malta',
        workflowId: 'workflow-1',
      },
      success: true,
    });
  });

  it('clears the schedule and unregisters the workflow scheduler', async () => {
    workflowSchedulerService.updateSchedule.mockResolvedValue({
      id: 'workflow-1',
      isScheduleEnabled: false,
      schedule: null,
      timezone: 'UTC',
    });

    const result = await handler.setWorkflowSchedule(
      { enabled: false, workflowId: 'workflow-1' },
      ctx,
    );

    expect(workflowSchedulerService.updateSchedule).toHaveBeenCalledWith(
      'workflow-1',
      'org-1',
      null,
      'UTC',
      false,
      undefined,
    );
    expect(result.data).toEqual({
      enabled: false,
      schedule: null,
      timezone: 'UTC',
      workflowId: 'workflow-1',
    });
  });

  it('preserves the stored cron and timezone when disabling without a new schedule', async () => {
    workflowsService.findOne.mockResolvedValue({
      id: 'workflow-1',
      isScheduleEnabled: true,
      schedule: '0 9 * * 1-5',
      timezone: 'America/New_York',
    });
    workflowSchedulerService.updateSchedule.mockResolvedValue({
      id: 'workflow-1',
      isScheduleEnabled: false,
      schedule: '0 9 * * 1-5',
      timezone: 'America/New_York',
    });

    const result = await handler.setWorkflowSchedule(
      { enabled: false, workflowId: 'workflow-1' },
      ctx,
    );

    expect(workflowSchedulerService.updateSchedule).toHaveBeenCalledWith(
      'workflow-1',
      'org-1',
      '0 9 * * 1-5',
      'America/New_York',
      false,
      undefined,
    );
    expect(result.data).toEqual({
      enabled: false,
      schedule: '0 9 * * 1-5',
      timezone: 'America/New_York',
      workflowId: 'workflow-1',
    });
  });

  it('rejects a workflow outside the caller organization', async () => {
    workflowsService.findOne.mockResolvedValue(null);

    await expect(
      handler.setWorkflowSchedule(
        {
          enabled: true,
          schedule: '0 9 * * *',
          workflowId: 'foreign-workflow',
        },
        ctx,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(workflowSchedulerService.updateSchedule).not.toHaveBeenCalled();
  });

  it('rejects an invalid cron expression before persisting', async () => {
    const result = handler.setWorkflowSchedule(
      {
        enabled: true,
        schedule: 'invalid-cron',
        workflowId: 'workflow-1',
      },
      ctx,
    );

    await expect(result).rejects.toBeInstanceOf(BadRequestException);
    await expect(result).rejects.toThrow(
      'Invalid cron expression "invalid-cron" for timezone "UTC". Use a valid cron expression such as "0 9 * * 1-5".',
    );
    expect(workflowSchedulerService.updateSchedule).not.toHaveBeenCalled();
  });
});

describe('AgentWorkflowToolExecuteService list / execute / inputs (tenant + contract)', () => {
  const workflowsService = {
    createWorkflow: vi.fn(),
    findAll: vi.fn(),
    findOne: vi.fn(),
  };
  const workflowExecutorService = {
    executeManualWorkflow: vi.fn(),
  };
  const workflowExecutionsService = {
    findAll: vi.fn(),
    findOne: vi.fn(),
  };
  const systemWorkflowRunner = {
    getWorkflow: vi.fn(),
    runWorkflow: vi.fn(),
  };
  const ctx = {
    organizationId: 'org-1',
    userId: 'user-1',
  } as ToolExecutionContext;

  const batchService = {
    quoteItemBatch: vi.fn(),
    startItemBatchExecution: vi.fn(),
  };
  const templateSummaryService = { get: vi.fn(), list: vi.fn() };
  const runVariations = { read: vi.fn() };

  let handler: AgentWorkflowToolExecuteService;

  beforeEach(() => {
    vi.clearAllMocks();
    systemWorkflowRunner.getWorkflow.mockReturnValue(undefined);
    templateSummaryService.get.mockResolvedValue(undefined);
    handler = new AgentWorkflowToolExecuteService(
      workflowsService as never,
      workflowExecutorService as never,
      {} as never,
      workflowExecutionsService as never,
      systemWorkflowRunner as never,
      batchService as never,
      templateSummaryService as never,
      runVariations as never,
    );
  });

  it('describes a catalog workflow by its key without creating a copy', async () => {
    templateSummaryService.get.mockResolvedValue({
      estimate: { credits: 48, status: 'quoted', unpricedNodeIds: [] },
      inputs: [{ key: 'startImage', required: true, type: 'image' }],
      key: 'image-to-video',
      name: 'Image to Video',
      outputs: ['video'],
      variations: 1,
    });

    const result = await handler.getWorkflowInputs(
      { workflowId: 'image-to-video' },
      ctx,
    );

    expect(templateSummaryService.get).toHaveBeenCalledWith(
      'image-to-video',
      'org-1',
    );
    expect(workflowsService.findOne).not.toHaveBeenCalled();
    expect(result.data).toEqual({
      estimate: { credits: 48, status: 'quoted', unpricedNodeIds: [] },
      inputs: [{ key: 'startImage', required: true, type: 'image' }],
      outputs: ['video'],
      variations: 1,
      workflowId: 'image-to-video',
      workflowName: 'Image to Video',
    });
  });

  it('refuses a workflow id that is not text before reading any workflow', async () => {
    const result = await handler.executeWorkflow(
      { workflowId: { not: 'wf-1' } },
      ctx,
    );

    expect(result).toMatchObject({
      error: 'workflowId is required',
      success: false,
    });
    expect(workflowsService.findOne).not.toHaveBeenCalled();
  });

  it('starts one batch over a list of items and returns its id', async () => {
    batchService.startItemBatchExecution.mockResolvedValue('batch-1');

    const result = await handler.executeWorkflow(
      {
        itemInputKey: 'sourceImage',
        items: ['asset-1', 'asset-2', 'asset-3'],
        variables: { motionPrompt: 'slow push in' },
        workflowId: 'wf-1',
      },
      ctx,
    );

    expect(batchService.startItemBatchExecution).toHaveBeenCalledWith({
      baseInput: { motionPrompt: 'slow push in' },
      itemInputKey: 'sourceImage',
      items: ['asset-1', 'asset-2', 'asset-3'],
      organizationId: 'org-1',
      userId: 'user-1',
      workflowId: 'wf-1',
    });
    expect(result).toEqual({
      creditsUsed: 0,
      data: {
        runId: 'batch-1',
        itemCount: 3,
        status: 'queued',
        workflowId: 'wf-1',
      },
      success: true,
    });
    expect(
      workflowExecutorService.executeManualWorkflow,
    ).not.toHaveBeenCalled();
  });

  it('quotes a batch and starts nothing', async () => {
    batchService.quoteItemBatch.mockResolvedValue({
      itemCount: 3,
      oneItemCredits: 40,
      totalCredits: 120,
    });

    const result = await handler.executeWorkflow(
      {
        itemInputKey: 'sourceImage',
        items: ['a', 'b', 'c'],
        quote: true,
        workflowId: 'wf-1',
      },
      ctx,
    );

    expect(result.data).toEqual({
      quote: { itemCount: 3, oneItemCredits: 40, totalCredits: 120 },
      workflowId: 'wf-1',
    });
    expect(batchService.startItemBatchExecution).not.toHaveBeenCalled();
  });

  it('refuses a list without the input it feeds', async () => {
    const result = await handler.executeWorkflow(
      { items: ['a'], workflowId: 'wf-1' },
      ctx,
    );

    expect(result.success).toBe(false);
    expect(result.error).toContain('itemInputKey is required');
    expect(batchService.startItemBatchExecution).not.toHaveBeenCalled();
  });

  it('refuses a list for a system workflow', async () => {
    systemWorkflowRunner.getWorkflow.mockReturnValue({ canonicalId: 'sys' });

    const result = await handler.executeWorkflow(
      { itemInputKey: 'x', items: ['a'], workflowId: 'sys' },
      ctx,
    );

    expect(result.error).toContain('needs a saved workflow');
  });

  it('returns the reason when a batch cannot start', async () => {
    batchService.startItemBatchExecution.mockRejectedValue(
      new BadRequestException('Missing required workflow inputs: motionPrompt'),
    );

    const result = await handler.executeWorkflow(
      { itemInputKey: 'sourceImage', items: ['a'], workflowId: 'wf-1' },
      ctx,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'Missing required workflow inputs: motionPrompt',
      success: false,
    });
  });

  it('lists workflows scoped to the caller organization only', async () => {
    workflowsService.findAll.mockResolvedValue({
      docs: [
        {
          description: 'Daily publish',
          id: 'wf-1',
          name: 'Publish',
          status: 'active',
          updatedAt: '2026-08-12T00:00:00.000Z',
        },
      ],
    });

    const result = await handler.listWorkflows({ limit: 5 }, ctx);

    expect(workflowsService.findAll).toHaveBeenCalledWith(
      {
        orderBy: { updatedAt: -1 },
        where: {
          isDeleted: false,
          organizationId: 'org-1',
        },
      },
      {},
    );
    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      count: 1,
      workflows: [
        {
          description: 'Daily publish',
          id: 'wf-1',
          name: 'Publish',
          status: 'active',
          updatedAt: '2026-08-12T00:00:00.000Z',
        },
      ],
    });
  });

  it('refuses to execute a workflow outside the organization', async () => {
    workflowsService.findOne.mockResolvedValue(null);

    const result = await handler.executeWorkflow(
      { workflowId: 'wf-foreign' },
      ctx,
    );

    expect(workflowsService.findOne).toHaveBeenCalledWith({
      id: 'wf-foreign',
      isDeleted: false,
      organizationId: 'org-1',
    });
    expect(result).toEqual({
      creditsUsed: 0,
      error: 'Workflow wf-foreign not found',
      success: false,
    });
    expect(
      workflowExecutorService.executeManualWorkflow,
    ).not.toHaveBeenCalled();
  });

  it('blocks execute when required inputs are missing', async () => {
    workflowsService.findOne.mockResolvedValue({
      id: 'wf-1',
      inputVariables: [
        { key: 'topic', required: true },
        { key: 'tone', required: false },
      ],
    });

    const result = await handler.executeWorkflow(
      { inputs: { tone: 'dry' }, workflowId: 'wf-1' },
      ctx,
    );

    expect(result.success).toBe(false);
    expect(result.error).toMatch(/Missing required workflow inputs: topic/);
    expect(
      workflowExecutorService.executeManualWorkflow,
    ).not.toHaveBeenCalled();
  });

  it('runs without the required inputs that have a default or are the brand', async () => {
    workflowsService.findOne.mockResolvedValue({
      brandId: 'brand-1',
      id: 'wf-1',
      inputVariables: [
        { defaultValue: 'instagram', key: 'platform', required: true },
        { key: 'brandId', required: true },
        { key: 'topic', required: true },
      ],
    });
    workflowExecutorService.executeManualWorkflow.mockResolvedValue({
      executionId: 'exec-1',
      status: 'RUNNING',
    });

    const result = await handler.executeWorkflow(
      { inputs: { topic: 'launch' }, workflowId: 'wf-1' },
      ctx,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      data: { id: 'exec-1', status: 'RUNNING', workflowId: 'wf-1' },
      success: true,
    });
  });

  it.each([
    [{ topic: ' ' }, 'topic'],
    [{ platform: '', topic: 'launch' }, 'platform'],
  ])('refuses the blank required input in %j', async (inputs, missing) => {
    workflowsService.findOne.mockResolvedValue({
      id: 'wf-1',
      inputVariables: [
        { defaultValue: 'instagram', key: 'platform', required: true },
        { key: 'topic', required: true },
      ],
    });

    const result = await handler.executeWorkflow(
      { inputs, workflowId: 'wf-1' },
      ctx,
    );

    expect(result.error).toContain(
      `Missing required workflow inputs: ${missing}.`,
    );
  });

  it('executes a manual workflow with org/user and accepts inputs alias', async () => {
    workflowsService.findOne.mockResolvedValue({
      id: 'wf-1',
      inputVariables: [{ key: 'topic', required: true }],
    });
    workflowExecutorService.executeManualWorkflow.mockResolvedValue({
      executionId: 'exec-1',
      status: 'RUNNING',
    });

    const result = await handler.executeWorkflow(
      { inputValues: { topic: 'launch' }, workflowId: 'wf-1' },
      ctx,
    );

    expect(workflowExecutorService.executeManualWorkflow).toHaveBeenCalledWith(
      'wf-1',
      'user-1',
      'org-1',
      { topic: 'launch' },
    );
    expect(result).toEqual({
      creditsUsed: 0,
      data: { id: 'exec-1', status: 'RUNNING', workflowId: 'wf-1' },
      success: true,
    });
  });

  it('passes variations to the run as an input', async () => {
    workflowsService.findOne.mockResolvedValue({
      id: 'wf-1',
      inputVariables: [],
    });
    workflowExecutorService.executeManualWorkflow.mockResolvedValue({
      executionId: 'exec-1',
      status: 'RUNNING',
    });

    const result = await handler.executeWorkflow(
      { variables: { topic: 'launch' }, variations: 1, workflowId: 'wf-1' },
      ctx,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      data: { id: 'exec-1', status: 'RUNNING', workflowId: 'wf-1' },
      success: true,
    });
    expect(workflowExecutorService.executeManualWorkflow).toHaveBeenCalledWith(
      'wf-1',
      'user-1',
      'org-1',
      { topic: 'launch', variations: 1 },
    );
  });

  it.each([0, -1, 1.5, '2'])('refuses variations %s', async (variations) => {
    const result = await handler.executeWorkflow(
      { variations, workflowId: 'wf-1' },
      ctx,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'variations must be a whole number of 1 or more',
      success: false,
    });
    expect(
      workflowExecutorService.executeManualWorkflow,
    ).not.toHaveBeenCalled();
  });

  describe('a catalog key as workflowId', () => {
    const key = 'youtube-thumbnail-script';
    const brandCtx = { ...ctx, brandId: 'brand-1' } as ToolExecutionContext;

    it('installs the pinned workflow under the selected brand, then runs the copy in the same call', async () => {
      workflowsService.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'copy-1',
          inputVariables: [{ key: 'titleText', required: true }],
        });
      workflowsService.createWorkflow.mockResolvedValue({ id: 'copy-1' });
      workflowExecutorService.executeManualWorkflow.mockResolvedValue({
        executionId: 'exec-1',
        status: 'RUNNING',
      });

      const result = await handler.executeWorkflow(
        { variables: { titleText: 'Padel' }, variations: 1, workflowId: key },
        brandCtx,
      );

      expect(workflowsService.createWorkflow).toHaveBeenCalledWith(
        'user-1',
        'org-1',
        expect.objectContaining({
          isScheduleEnabled: false,
          metadata: expect.objectContaining({ sourceTemplateId: key }),
          templateId: key,
        }),
        'brand-1',
        undefined,
      );
      expect(workflowsService.findOne).toHaveBeenNthCalledWith(1, {
        brandId: 'brand-1',
        isDeleted: false,
        organizationId: 'org-1',
        sourceTemplateId: key,
      });
      expect(
        workflowExecutorService.executeManualWorkflow,
      ).toHaveBeenCalledWith('copy-1', 'user-1', 'org-1', {
        titleText: 'Padel',
        variations: 1,
      });
      expect(result).toEqual({
        creditsUsed: 0,
        data: {
          catalogKey: key,
          id: 'exec-1',
          installedNow: true,
          installedWorkflowId: 'copy-1',
          status: 'RUNNING',
          workflowId: 'copy-1',
        },
        success: true,
      });
    });

    it('installs under an explicit brandId over the selected one', async () => {
      workflowsService.findOne
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({ id: 'copy-2', inputVariables: [] });
      workflowsService.createWorkflow.mockResolvedValue({ id: 'copy-2' });
      workflowExecutorService.executeManualWorkflow.mockResolvedValue({
        executionId: 'exec-3',
        status: 'RUNNING',
      });

      const result = await handler.executeWorkflow(
        { brandId: 'brand-2', workflowId: key },
        brandCtx,
      );

      expect(result.data).toMatchObject({
        installedNow: true,
        installedWorkflowId: 'copy-2',
      });

      expect(workflowsService.createWorkflow).toHaveBeenCalledWith(
        'user-1',
        'org-1',
        expect.objectContaining({ templateId: key }),
        'brand-2',
        undefined,
      );
    });

    it('refuses a media workflow with no brand before installing a copy', async () => {
      const result = await handler.executeWorkflow({ workflowId: key }, ctx);

      expect(result).toEqual({
        creditsUsed: 0,
        error: expect.stringContaining('needs a brand'),
        success: false,
      });
      expect(result.data).toBeUndefined();
      expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
    });

    it('runs the copy an earlier call installed for the brand instead of installing another', async () => {
      workflowsService.findOne.mockResolvedValue({
        id: 'copy-1',
        inputVariables: [],
      });
      workflowExecutorService.executeManualWorkflow.mockResolvedValue({
        executionId: 'exec-2',
        status: 'RUNNING',
      });

      const result = await handler.executeWorkflow(
        { workflowId: key },
        brandCtx,
      );

      expect(result.success).toBe(true);
      expect(result.data).toMatchObject({
        id: 'exec-2',
        installedNow: false,
        installedWorkflowId: 'copy-1',
        workflowId: 'copy-1',
      });
      expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
    });

    it('leaves an unknown id to the saved-workflow lookup', async () => {
      workflowsService.findOne.mockResolvedValue(null);

      const result = await handler.executeWorkflow(
        { workflowId: 'not-in-the-catalog' },
        ctx,
      );

      expect(workflowsService.createWorkflow).not.toHaveBeenCalled();
      expect(result).toEqual({
        creditsUsed: 0,
        error: 'Workflow not-in-the-catalog not found',
        success: false,
      });
    });
  });

  it('executes a hidden system workflow through the shared runner, not a workflow-ID special case', async () => {
    const longFormResult = {
      content: 'Long-form result',
      contentId: 'article-1',
      outputType: 'x-article',
      sourceArtifactId: 'artifact-1',
      summary: 'Summary text',
      title: 'Video title',
      videoId: 'video-1',
      youtubeUrl: 'https://youtu.be/video-1',
    };
    systemWorkflowRunner.getWorkflow.mockReturnValue({
      canonicalId: YOUTUBE_LONG_FORM_WORKFLOW_ID,
      definition: {
        inputVariables: [
          { key: 'youtubeUrl', required: true },
          { defaultValue: 'article', key: 'outputType', required: true },
          { defaultValue: 'account', key: 'persistence', required: true },
          { defaultValue: 'ttl', key: 'retentionPolicy', required: true },
          { key: 'brandId', required: false },
        ],
      },
      label: 'YouTube to Long-form Text',
    });
    systemWorkflowRunner.runWorkflow.mockResolvedValue({
      provenance: { executionId: 'execution-1' },
      result: longFormResult,
    });

    const result = await handler.executeWorkflow(
      {
        variables: {
          outputType: 'x-article',
          youtubeUrl: 'https://youtu.be/video-1',
        },
        workflowId: YOUTUBE_LONG_FORM_WORKFLOW_ID,
      },
      ctx,
    );

    expect(systemWorkflowRunner.runWorkflow).toHaveBeenCalledWith({
      actionType: YOUTUBE_LONG_FORM_WORKFLOW_ID,
      canonicalId: YOUTUBE_LONG_FORM_WORKFLOW_ID,
      inputValues: {
        outputType: 'x-article',
        persistence: 'account',
        retentionPolicy: 'ttl',
        youtubeUrl: 'https://youtu.be/video-1',
      },
      metadata: { origin: 'agent' },
      organizationId: 'org-1',
      source: 'AgentWorkflowToolExecuteService.executeWorkflow',
      userId: 'user-1',
    });
    expect(workflowsService.findOne).not.toHaveBeenCalled();
    expect(
      workflowExecutorService.executeManualWorkflow,
    ).not.toHaveBeenCalled();
    expect(result).toEqual({
      creditsUsed: 0,
      data: {
        id: 'execution-1',
        result: longFormResult,
        status: 'COMPLETED',
        workflowId: 'youtube-to-long-form-text',
      },
      success: true,
    });
  });

  it('rejects a hidden system workflow when required inputs are missing', async () => {
    systemWorkflowRunner.getWorkflow.mockReturnValue({
      canonicalId: YOUTUBE_LONG_FORM_WORKFLOW_ID,
      definition: {
        inputVariables: [
          { key: 'youtubeUrl', required: true },
          { defaultValue: 'article', key: 'outputType', required: true },
        ],
      },
      label: 'YouTube to Long-form Text',
    });

    const result = await handler.executeWorkflow(
      {
        variables: {},
        workflowId: YOUTUBE_LONG_FORM_WORKFLOW_ID,
      },
      ctx,
    );

    expect(result).toEqual({
      creditsUsed: 0,
      error:
        'Missing required workflow inputs: youtubeUrl. Use get_workflow_inputs to discover expected variables.',
      success: false,
    });
    expect(systemWorkflowRunner.runWorkflow).not.toHaveBeenCalled();
  });

  it('returns workflow inputs for the org-scoped workflow only', async () => {
    workflowsService.findOne.mockResolvedValue({
      id: 'wf-1',
      inputVariables: [
        {
          description: 'Topic',
          key: 'topic',
          label: 'Topic',
          required: true,
          type: 'string',
        },
      ],
      label: 'Launch pack',
    });

    const result = await handler.getWorkflowInputs({ workflowId: 'wf-1' }, ctx);

    expect(workflowsService.findOne).toHaveBeenCalledWith({
      id: 'wf-1',
      isDeleted: false,
      organizationId: 'org-1',
    });
    expect(result.success).toBe(true);
    expect(result.data).toEqual({
      inputs: [
        {
          defaultValue: null,
          description: 'Topic',
          key: 'topic',
          label: 'Topic',
          required: true,
          type: 'string',
        },
      ],
      workflowId: 'wf-1',
      workflowName: 'Launch pack',
    });
  });

  it('describes a hidden system workflow from its registered input contract', async () => {
    systemWorkflowRunner.getWorkflow.mockReturnValue({
      canonicalId: YOUTUBE_LONG_FORM_WORKFLOW_ID,
      definition: {
        inputVariables: [
          {
            description: 'Public YouTube video URL with spoken audio.',
            key: 'youtubeUrl',
            label: 'YouTube URL',
            required: true,
            type: 'url',
          },
          {
            defaultValue: 'article',
            description: 'Long-form output format to persist.',
            key: 'outputType',
            label: 'Output format',
            required: true,
            type: 'enum',
            validation: {
              options: [
                'article',
                'linkedin-article',
                'x-article',
                'newsletter',
              ],
            },
          },
        ],
      },
      label: 'YouTube to Long-form Text',
    });

    const result = await handler.getWorkflowInputs(
      { workflowId: YOUTUBE_LONG_FORM_WORKFLOW_ID },
      ctx,
    );

    expect(workflowsService.findOne).not.toHaveBeenCalled();
    expect(result).toEqual({
      creditsUsed: 0,
      data: {
        inputs: [
          {
            defaultValue: null,
            description: 'Public YouTube video URL with spoken audio.',
            key: 'youtubeUrl',
            label: 'YouTube URL',
            required: true,
            type: 'url',
          },
          {
            defaultValue: 'article',
            description: 'Long-form output format to persist.',
            key: 'outputType',
            label: 'Output format',
            required: true,
            type: 'enum',
            validation: {
              options: [
                'article',
                'linkedin-article',
                'x-article',
                'newsletter',
              ],
            },
          },
        ],
        workflowId: YOUTUBE_LONG_FORM_WORKFLOW_ID,
        workflowName: 'YouTube to Long-form Text',
      },
      success: true,
    });
  });
});

describe('AgentWorkflowToolExecuteService listWorkflowRuns / getWorkflowRun', () => {
  const workflowExecutionsService = {
    findCustomerPage: vi.fn(),
    findOne: vi.fn(),
    withCharges: vi.fn(
      async (_organizationId: string, runs: unknown[]) => runs,
    ),
  };
  const batchService = { readBatchResults: vi.fn() };
  const runVariations = { read: vi.fn() };
  const ctx = {
    organizationId: 'org-1',
    userId: 'user-1',
  } as ToolExecutionContext;

  let handler: AgentWorkflowToolExecuteService;

  beforeEach(() => {
    vi.clearAllMocks();
    batchService.readBatchResults.mockResolvedValue(null);
    runVariations.read.mockResolvedValue(null);
    handler = new AgentWorkflowToolExecuteService(
      {} as never,
      {} as never,
      {} as never,
      workflowExecutionsService as never,
      {} as never,
      batchService as never,
      {} as never,
      runVariations as never,
    );
  });

  it('adds each variation with its Library asset id, the skipped ones included', async () => {
    const variations = {
      available: 3,
      runId: 'run-1',
      status: 'COMPLETED',
      variations: [
        { assetId: 'img-1', status: 'completed', variationIndex: 1 },
        { status: 'skipped', variationIndex: 2 },
        { status: 'skipped', variationIndex: 3 },
      ],
    };
    workflowExecutionsService.findOne.mockResolvedValue({
      id: 'run-1',
    });
    runVariations.read.mockResolvedValue(variations);

    const result = await handler.getWorkflowRun({ runId: 'run-1' }, ctx);

    expect(runVariations.read).toHaveBeenCalledWith('org-1', 'run-1');
    expect(result.data).toEqual({ run: { id: 'run-1' }, variations });
  });

  it('adds each item of a run over a list, in the order the list was given', async () => {
    const batch = {
      runId: 'batch-1',
      doneCount: 2,
      failedCount: 1,
      itemCount: 3,
      items: [
        { index: 0, outputAssetId: 'video-a', status: 'completed' },
        { error: 'Provider refused', index: 1, status: 'failed' },
        { index: 2, status: 'running' },
      ],
      status: 'RUNNING',
    };
    workflowExecutionsService.findOne.mockResolvedValue({
      id: 'batch-1',
    });
    batchService.readBatchResults.mockResolvedValue(batch);

    const result = await handler.getWorkflowRun({ runId: 'batch-1' }, ctx);

    expect(batchService.readBatchResults).toHaveBeenCalledWith(
      'org-1',
      'batch-1',
    );
    expect(result.data).toEqual({ batch, run: { id: 'batch-1' } });
  });

  it('lists workflow runs scoped to the caller organization, converting offset to page', async () => {
    workflowExecutionsService.findCustomerPage.mockResolvedValue({
      docs: [{ id: 'run-1', status: 'COMPLETED' }],
    });

    const result = await handler.listWorkflowRuns(
      { limit: 10, offset: 20, status: 'COMPLETED', workflowId: 'wf-1' },
      ctx,
    );

    expect(workflowExecutionsService.findCustomerPage).toHaveBeenCalledWith(
      'org-1',
      {
        orderBy: { createdAt: -1 },
        where: {
          isDeleted: false,
          organizationId: 'org-1',
          status: 'COMPLETED',
          workflowId: 'wf-1',
        },
      },
      { limit: 10, page: 3 },
    );
    expect(result).toEqual({
      creditsUsed: 0,
      data: { count: 1, runs: [{ id: 'run-1', status: 'COMPLETED' }] },
      success: true,
    });
  });

  it("keeps teammates' internal runs from a caller limited to some brands", async () => {
    workflowExecutionsService.findCustomerPage.mockResolvedValue({ docs: [] });
    workflowExecutionsService.findOne.mockResolvedValue(null);

    await runWithBrandLimit(['brand-1'], async () => {
      await handler.listWorkflowRuns({}, ctx);
      await handler.getWorkflowRun({ runId: 'run-1' }, ctx);
    });

    const ownOrCustomerRun = {
      OR: expect.arrayContaining([{ userId: ctx.userId }]),
    };
    expect(
      workflowExecutionsService.findCustomerPage.mock.lastCall?.[1].where,
    ).toMatchObject({ AND: [ownOrCustomerRun], organizationId: 'org-1' });
    expect(workflowExecutionsService.findOne.mock.lastCall?.[0]).toMatchObject({
      AND: [ownOrCustomerRun],
      id: 'run-1',
      organizationId: 'org-1',
    });
  });

  it('defaults to page 1 and limit 20 with no filters', async () => {
    workflowExecutionsService.findCustomerPage.mockResolvedValue({ docs: [] });

    const result = await handler.listWorkflowRuns({}, ctx);

    expect(workflowExecutionsService.findCustomerPage).toHaveBeenCalledWith(
      'org-1',
      {
        orderBy: { createdAt: -1 },
        where: {
          isDeleted: false,
          organizationId: 'org-1',
        },
      },
      { limit: 20, page: 1 },
    );
    expect(result).toEqual({
      creditsUsed: 0,
      data: { count: 0, runs: [] },
      success: true,
    });
  });

  it('opens a run with what it was charged, not its catalog prices', async () => {
    const charged = {
      creditsUsed: 225,
      id: 'run-1',
      nodeResults: [{ creditsUsed: 225, nodeId: 'clip' }],
    };
    workflowExecutionsService.findOne.mockResolvedValue({
      ...charged,
      creditsUsed: 10,
      nodeResults: [{ creditsUsed: 10, nodeId: 'clip' }],
    });
    workflowExecutionsService.withCharges.mockResolvedValueOnce([charged]);

    const result = await handler.getWorkflowRun({ runId: 'run-1' }, ctx);

    expect(result.data?.run).toEqual(charged);
  });

  it('returns a workflow run scoped to the caller organization', async () => {
    workflowExecutionsService.findOne.mockResolvedValue({
      id: 'run-1',
      status: 'COMPLETED',
    });

    const result = await handler.getWorkflowRun({ runId: 'run-1' }, ctx);

    expect(workflowExecutionsService.findOne).toHaveBeenCalledWith({
      id: 'run-1',
      organizationId: 'org-1',
    });
    expect(result).toEqual({
      creditsUsed: 0,
      data: { run: { id: 'run-1', status: 'COMPLETED' } },
      success: true,
    });
  });

  it('gives a brand-limited execution runs without their credits', async () => {
    const charged = {
      creditsUsed: 7,
      id: 'run-1',
      nodeResults: [{ creditsUsed: 7, nodeId: 'clip' }],
    };
    const uncharged = { id: 'run-1', nodeResults: [{ nodeId: 'clip' }] };
    workflowExecutionsService.findCustomerPage.mockResolvedValue({
      docs: [charged],
    });
    workflowExecutionsService.findOne.mockResolvedValue(charged);

    const listed = await runWithBrandLimit(['brand-1'], () =>
      handler.listWorkflowRuns({}, ctx),
    );
    const read = await runWithBrandLimit(['brand-1'], () =>
      handler.getWorkflowRun({ runId: 'run-1' }, ctx),
    );

    expect(listed.data?.runs).toEqual([uncharged]);
    expect(read.data?.run).toEqual(uncharged);
  });

  it('requires a runId', async () => {
    const result = await handler.getWorkflowRun({}, ctx);

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'runId is required',
      success: false,
    });
    expect(workflowExecutionsService.findOne).not.toHaveBeenCalled();
  });

  it('returns an error when the run is missing or belongs to another organization', async () => {
    workflowExecutionsService.findOne.mockResolvedValue(null);

    const result = await handler.getWorkflowRun({ runId: 'run-2' }, ctx);

    expect(result).toEqual({
      creditsUsed: 0,
      error: 'Workflow run run-2 not found',
      success: false,
    });
  });
});

describe('AgentWorkflowToolExecuteService partial reruns', () => {
  const workflows = { findOne: vi.fn() };
  const executor = {
    executePartialWorkflowDocument: vi.fn(),
    executeManualWorkflow: vi.fn(),
  };
  const system = { getWorkflow: vi.fn(), runWorkflow: vi.fn() };
  const ctx = {
    brandId: 'brand-1',
    organizationId: 'org-1',
    userId: 'user-1',
    validatedScope: {
      brandId: 'brand-1',
      contextVersion: 2,
      isVersionExplicit: true,
      organizationId: 'org-1',
      source: 'explicit',
      threadId: 'thread-1',
      userId: 'user-1',
    },
  } as ToolExecutionContext;
  const workflow = {
    id: 'wf-1',
    nodes: [{ id: 'voice' }, { id: 'lipsync' }],
    lockedNodeIds: [],
    inputVariables: [{ key: 'language', required: true }],
  };
  const service = new AgentWorkflowToolExecuteService(
    workflows as never,
    executor as never,
    {} as never,
    {} as never,
    system as never,
    {} as never,
    {} as never,
    {} as never,
  );
  beforeEach(() => {
    vi.resetAllMocks();
    workflows.findOne.mockResolvedValue(workflow);
    executor.executePartialWorkflowDocument.mockResolvedValue({
      executionId: 'run-1',
      status: 'completed',
    });
  });
  it('preserves input variables and the validated brand scope on partial dispatch', async () => {
    const result = await service.executeWorkflow(
      {
        workflowId: 'wf-1',
        nodeIds: ['voice', 'lipsync'],
        variables: { language: 'es' },
      },
      ctx,
    );
    expect(workflows.findOne).toHaveBeenCalledWith({
      id: 'wf-1',
      isDeleted: false,
      organizationId: 'org-1',
    });
    expect(executor.executePartialWorkflowDocument).toHaveBeenCalledWith(
      workflow,
      'user-1',
      'org-1',
      ['voice', 'lipsync'],
      true,
      { language: 'es' },
      ctx.validatedScope,
    );
    expect(executor.executeManualWorkflow).not.toHaveBeenCalled();
    expect(result.success).toBe(true);
  });
  it('does not dispatch a partial execution outside the tenant', async () => {
    workflows.findOne.mockResolvedValue(null);
    const result = await service.executeWorkflow(
      { workflowId: 'wf-foreign', nodeIds: ['voice'] },
      ctx,
    );
    expect(result.success).toBe(false);
    expect(executor.executePartialWorkflowDocument).not.toHaveBeenCalled();
  });
  it('propagates scope rejection from the authorization boundary', async () => {
    executor.executePartialWorkflowDocument.mockRejectedValue(
      new Error('Workflow belongs to a different brand'),
    );
    await expect(
      service.executeWorkflow(
        { workflowId: 'wf-1', nodeIds: ['voice'], inputs: { language: 'es' } },
        ctx,
      ),
    ).rejects.toThrow('different brand');
    expect(executor.executeManualWorkflow).not.toHaveBeenCalled();
  });
  it.each([
    { nodeIds: [] },
    { nodeIds: ['voice', 'voice'] },
    { nodeIds: ['missing'] },
    { nodeIds: [''] },
  ])('rejects invalid selected node IDs %j', async ({ nodeIds }) => {
    const result = await service.executeWorkflow(
      { workflowId: 'wf-1', nodeIds, variables: { language: 'es' } },
      ctx,
    );
    expect(result.success).toBe(false);
    expect(executor.executePartialWorkflowDocument).not.toHaveBeenCalled();
  });
  it('requires variables on partial runs instead of silently dropping them', async () => {
    const result = await service.executeWorkflow(
      { workflowId: 'wf-1', nodeIds: ['voice'] },
      ctx,
    );
    expect(result.error).toContain('language');
    expect(executor.executePartialWorkflowDocument).not.toHaveBeenCalled();
  });
  it('rejects selected locked nodes rather than silently keeping stale speech', async () => {
    workflows.findOne.mockResolvedValue({
      ...workflow,
      lockedNodeIds: ['voice'],
    });
    const result = await service.executeWorkflow(
      { workflowId: 'wf-1', nodeIds: ['voice'], variables: { language: 'es' } },
      ctx,
    );
    expect(result.error).toContain('locked');
    expect(executor.executePartialWorkflowDocument).not.toHaveBeenCalled();
  });
  it('passes explicit lock override to execution', async () => {
    workflows.findOne.mockResolvedValue({
      ...workflow,
      lockedNodeIds: ['voice'],
    });
    await service.executeWorkflow(
      {
        workflowId: 'wf-1',
        nodeIds: ['voice'],
        variables: { language: 'es' },
        respectLocks: false,
      },
      ctx,
    );
    expect(executor.executePartialWorkflowDocument.mock.calls[0][4]).toBe(
      false,
    );
  });
  it.each(['failed', 'FAILED'])(
    'does not report %s partial execution as success',
    async (status) => {
      executor.executePartialWorkflowDocument.mockResolvedValue({
        executionId: 'run-1',
        status,
        error: 'Missing upstream cache',
      });
      const result = await service.executeWorkflow(
        {
          workflowId: 'wf-1',
          nodeIds: ['voice'],
          variables: { language: 'es' },
        },
        ctx,
      );
      expect(result).toMatchObject({
        success: false,
        error: 'Missing upstream cache',
      });
    },
  );
  it('requires installation before partial execution of a system workflow', async () => {
    system.getWorkflow.mockReturnValue({ definition: { inputVariables: [] } });
    const result = await service.executeWorkflow(
      { workflowId: 'system-1', nodeIds: ['voice'] },
      ctx,
    );
    expect(result.error).toContain('saved workflow');
    expect(system.runWorkflow).not.toHaveBeenCalled();
  });
});

vi.mock(
  '@api/collections/workflow-executions/services/workflow-executions.service',
  () => ({ WorkflowExecutionsService: class {} }),
);
vi.mock(
  '@api/collections/workflows/services/workflow-executor.service',
  () => ({ WorkflowExecutorService: class {} }),
);
vi.mock(
  '@api/collections/workflows/services/workflow-scheduler.service',
  () => ({ WorkflowSchedulerService: class {} }),
);
vi.mock('@api/collections/workflows/services/workflows.service', () => ({
  WorkflowsService: class {},
}));
vi.mock('@api/collections/workflows/system-workflow-runner.service', () => ({
  SystemWorkflowRunnerService: class {},
}));
