import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock(
  '@api/collections/workflow-executions/services/workflow-executions.service',
  () => ({ WorkflowExecutionsService: class {} }),
);

vi.mock(
  '@api/services/agent-source-ingest/agent-source-ingest.service',
  () => ({ AgentSourceIngestService: class {} }),
);
vi.mock('@api/shared/modules/prisma/prisma.service', () => ({
  PrismaService: class {},
}));
vi.mock(
  '@api/services/agent-orchestrator/agent-stream-publisher.service',
  () => ({ AgentStreamPublisherService: class {} }),
);
vi.mock('@api/services/content-quality/content-quality-scorer.service', () => ({
  ContentQualityScorerService: class {},
}));

import { AGENT_RUN_REPLY_EVENT } from '@api/services/agent-orchestrator/constants/agent-run-reply-event.constant';
import { AgentWorkObjectService } from '@api/services/agent-orchestrator/tools/agent-work-object.service';
import { EventEmitter2 } from '@nestjs/event-emitter';

describe('AgentWorkObjectService review and scope boundary', () => {
  const scope = {
    threadId: 'thread-1',
    organizationId: 'org-1',
    userId: 'user-1',
    brandId: 'brand-1',
  };
  const context = { ...scope, validatedScope: { ...scope, contextVersion: 1 } };
  const prisma = {
    agentThreadSnapshot: { findFirst: vi.fn() },
    workflowExecution: { findFirst: vi.fn() },
    agentThread: { findFirst: vi.fn() },
    ingredient: { findMany: vi.fn(), findFirst: vi.fn(), updateMany: vi.fn() },
  };
  const publisher = { publishWorkEvent: vi.fn(), publishInputRequest: vi.fn() };
  const scorer = { scoreText: vi.fn() };
  const executions = { cancelExecution: vi.fn() };
  const brandContextAsks = { recordAsk: vi.fn() };
  let service: AgentWorkObjectService;
  let ingredient: Record<string, unknown>;
  beforeEach(() => {
    vi.resetAllMocks();
    ingredient = {
      id: 'work-1',
      version: 1,
      updatedAt: new Date(),
      category: 'TEXT',
      providerData: {
        agentWorkObject: {
          threadId: scope.threadId,
          kind: 'script',
          title: 'Launch script',
          body: 'A complete script.',
          reviewStatus: 'pending',
        },
      },
    };
    prisma.agentThread.findFirst.mockResolvedValue({
      config: { sessionIngredientIds: ['work-1'] },
    });
    prisma.ingredient.findFirst.mockImplementation(async () => ingredient);
    prisma.ingredient.findMany.mockImplementation(async () => [ingredient]);
    prisma.ingredient.updateMany.mockResolvedValue({ count: 1 });
    service = new AgentWorkObjectService(
      prisma as never,
      publisher as never,
      scorer as never,
      executions as never,
      {} as never,
      brandContextAsks as never,
    );
  });
  it('requires the exact organization, brand and thread owner', async () => {
    prisma.agentThread.findFirst.mockResolvedValue(null);
    await expect(service.list(scope, 'session-1')).rejects.toThrow();
    expect(prisma.agentThread.findFirst).toHaveBeenCalledWith({
      where: {
        id: scope.threadId,
        organizationId: scope.organizationId,
        userId: scope.userId,
        brandId: scope.brandId,
        isDeleted: false,
      },
    });
  });
  it('blocks review until this session has viewed this revision', async () => {
    await expect(
      service.action(scope, 'work-1', {
        action: 'review',
        revision: 1,
        sessionId: 'session-1',
      }),
    ).rejects.toThrow('View this version');
    expect(prisma.ingredient.updateMany).not.toHaveBeenCalled();
  });
  it('rejects stale edits without overwriting the canonical artifact', async () => {
    await expect(
      service.action(scope, 'work-1', {
        action: 'edit',
        revision: 0,
        sessionId: 'session-1',
        body: 'New script',
      }),
    ).rejects.toThrow('changed');
  });
  it('invalidates review and view evidence when editing', async () => {
    await service.action(scope, 'work-1', {
      action: 'edit',
      revision: 1,
      sessionId: 'session-1',
      body: 'Updated script',
    });
    const update = prisma.ingredient.updateMany.mock.calls[0][0];
    expect(update.data.version).toBe(2);
    expect(update.data.providerData.agentWorkObject).toMatchObject({
      body: 'Updated script',
      reviewStatus: 'pending',
    });
    expect(
      update.data.providerData.agentWorkObject.viewedSessionId,
    ).toBeUndefined();
  });
  it('blocks generation for pending, failed and running reviews', async () => {
    for (const reviewStatus of ['pending', 'reviewing', 'failed']) {
      ingredient.providerData = {
        agentWorkObject: {
          threadId: scope.threadId,
          kind: 'script',
          title: 'Script',
          reviewStatus,
        },
      };
      await expect(service.assertReady(context as never)).rejects.toThrow(
        'Review your draft',
      );
    }
  });
  it('allows generation only after a passed or explicitly skipped review', async () => {
    for (const reviewStatus of ['passed', 'skipped']) {
      ingredient.providerData = {
        agentWorkObject: {
          threadId: scope.threadId,
          kind: 'script',
          title: 'Script',
          reviewStatus,
        },
      };
      await expect(
        service.assertReady(context as never),
      ).resolves.toBeUndefined();
    }
  });
  it('returns false for a stale review before scoring', async () => {
    await expect(service.review(scope, 'work-1', 'old-token')).resolves.toBe(
      false,
    );
    expect(scorer.scoreText).not.toHaveBeenCalled();
  });
  it.each([0, 1])(
    'reports whether review completion won the compare-and-swap (%i)',
    async (count) => {
      ingredient.providerData = {
        agentWorkObject: {
          threadId: scope.threadId,
          kind: 'script',
          title: 'Script',
          body: 'Draft',
          reviewStatus: 'reviewing',
          reviewToken: 'token-1',
        },
      };
      scorer.scoreText.mockResolvedValue({ score: 8 });
      prisma.ingredient.updateMany.mockResolvedValue({ count });
      await expect(service.review(scope, 'work-1', 'token-1')).resolves.toBe(
        count === 1,
      );
      expect(
        publisher.publishWorkEvent.mock.calls.filter(
          ([event]) => event.event === 'tool_completed',
        ),
      ).toHaveLength(count);
    },
  );

  it('keeps cancelled reviews from recording a late pass', async () => {
    let finish: (value: { score: number }) => void = () => {};
    scorer.scoreText.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    ingredient.providerData = {
      agentWorkObject: {
        threadId: scope.threadId,
        kind: 'script',
        title: 'Script',
        body: 'Draft',
        reviewStatus: 'reviewing',
        reviewToken: 'token-1',
      },
    };
    const reviewing = service.review(scope, 'work-1', 'token-1');
    await vi.waitFor(() => expect(scorer.scoreText).toHaveBeenCalled());
    ingredient.providerData = {
      agentWorkObject: {
        threadId: scope.threadId,
        kind: 'script',
        title: 'Script',
        reviewStatus: 'pending',
      },
    };
    finish({ score: 8 });
    await expect(reviewing).resolves.toBe(false);
    expect(prisma.ingredient.updateMany).not.toHaveBeenCalled();
  });
  it.each(['FAILED', 'CANCELLED', 'COMPLETED'])(
    'allows retry and edit after the durable review job becomes %s',
    async (status) => {
      ingredient.providerData = {
        agentWorkObject: {
          threadId: scope.threadId,
          kind: 'script',
          title: 'Draft',
          body: 'Original draft',
          reviewStatus: 'reviewing',
          reviewToken: 'old-token',
          reviewExecutionId: 'old-job',
          viewedSessionId: 'session-1',
          viewedRevision: 1,
        },
      };
      prisma.workflowExecution.findFirst.mockResolvedValue({
        id: 'old-job',
        status,
      });
      expect(
        (await service.list(scope, 'session-1')).workObjects[0].reviewStatus,
      ).toBe('failed');
      await expect(
        service.action(scope, 'work-1', {
          action: 'review',
          revision: 1,
          sessionId: 'session-1',
        }),
      ).resolves.toEqual(expect.any(String));
      const retry =
        prisma.ingredient.updateMany.mock.calls[0][0].data.providerData
          .agentWorkObject;
      expect(retry.reviewStatus).toBe('reviewing');
      expect(retry.reviewExecutionId).toBeUndefined();
      await expect(
        service.action(scope, 'work-1', {
          action: 'edit',
          revision: 1,
          sessionId: 'session-1',
          body: 'Revised draft',
        }),
      ).resolves.toBeUndefined();
    },
  );

  it.each(['passed', 'failed'])(
    'preserves a persisted %s result when its review workflow completed',
    async (reviewStatus) => {
      ingredient.providerData = {
        agentWorkObject: {
          threadId: scope.threadId,
          kind: 'script',
          title: 'Draft',
          body: 'Draft',
          reviewStatus,
          reviewExecutionId: 'completed-job',
        },
      };
      prisma.workflowExecution.findFirst.mockResolvedValue({
        id: 'completed-job',
        status: 'COMPLETED',
      });
      expect(
        (await service.list(scope, 'session-1')).workObjects[0].reviewStatus,
      ).toBe(reviewStatus);
      expect(prisma.workflowExecution.findFirst).not.toHaveBeenCalled();
    },
  );

  it('does not publish a review completion when cancellation wins the final CAS', async () => {
    ingredient.providerData = {
      agentWorkObject: {
        threadId: scope.threadId,
        kind: 'script',
        title: 'Draft',
        body: 'Draft',
        reviewStatus: 'reviewing',
        reviewToken: 'token-1',
      },
    };
    scorer.scoreText.mockResolvedValue({ score: 8, suggestions: [] });
    prisma.ingredient.updateMany.mockResolvedValue({ count: 0 });
    await service.review(scope, 'work-1', 'token-1', 'review-job');
    expect(publisher.publishWorkEvent).toHaveBeenCalledOnce();
    expect(publisher.publishWorkEvent).toHaveBeenCalledWith(
      expect.objectContaining({ event: 'tool_started', runId: 'review-job' }),
    );
  });

  it('merges review completion onto the latest same-token linkage and view state', async () => {
    const initial = {
      threadId: scope.threadId,
      kind: 'script',
      title: 'Draft',
      body: 'Draft',
      reviewStatus: 'reviewing',
      reviewToken: 'token-1',
    };
    ingredient.providerData = { agentWorkObject: initial };
    scorer.scoreText.mockImplementation(async () => {
      ingredient.providerData = {
        agentWorkObject: {
          ...initial,
          reviewExecutionId: 'linked-job',
          viewedSessionId: 'new-tab',
          viewedRevision: 1,
        },
      };
      return { score: 8, suggestions: [] };
    });
    await service.review(scope, 'work-1', 'token-1', 'review-job');
    const write = prisma.ingredient.updateMany.mock.calls[0][0];
    expect(write.where.providerData).toEqual({
      path: ['agentWorkObject', 'reviewToken'],
      equals: 'token-1',
    });
    expect(write.data.providerData.agentWorkObject).toMatchObject({
      reviewStatus: 'passed',
      reviewExecutionId: 'linked-job',
      viewedSessionId: 'new-tab',
    });
    expect(write.data.providerData.agentWorkObject.reviewToken).toBeUndefined();
  });

  it('does not roll back a newer review when an older dispatch fails', async () => {
    ingredient.providerData = {
      agentWorkObject: {
        threadId: scope.threadId,
        kind: 'script',
        title: 'Draft',
        reviewStatus: 'reviewing',
        reviewToken: 'review-B',
        reviewExecutionId: 'execution-B',
      },
    };
    await service.cancelPreparedReview(scope, 'work-1', 'review-A');
    expect(prisma.ingredient.updateMany).not.toHaveBeenCalled();
    expect(executions.cancelExecution).not.toHaveBeenCalled();
  });

  it('preserves a replacement review created between the rollback read and write', async () => {
    ingredient.providerData = {
      agentWorkObject: {
        threadId: scope.threadId,
        kind: 'script',
        title: 'Draft',
        reviewStatus: 'reviewing',
        reviewToken: 'review-A',
        reviewExecutionId: 'execution-A',
      },
    };
    prisma.ingredient.updateMany.mockResolvedValue({ count: 0 });
    await service.cancelPreparedReview(scope, 'work-1', 'review-A');
    expect(prisma.ingredient.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          id: 'work-1',
          organizationId: scope.organizationId,
          brandId: scope.brandId,
          isDeleted: false,
          version: 1,
          updatedAt: ingredient.updatedAt,
          providerData: {
            path: ['agentWorkObject', 'reviewToken'],
            equals: 'review-A',
          },
        }),
      }),
    );
    expect(executions.cancelExecution).not.toHaveBeenCalled();
  });

  it('rolls back and cancels only its own prepared review execution', async () => {
    ingredient.providerData = {
      agentWorkObject: {
        threadId: scope.threadId,
        kind: 'script',
        title: 'Draft',
        reviewStatus: 'reviewing',
        reviewToken: 'review-A',
        reviewExecutionId: 'execution-A',
      },
    };
    prisma.workflowExecution.findFirst.mockResolvedValue({ id: 'execution-A' });
    await service.cancelPreparedReview(scope, 'work-1', 'review-A');
    expect(
      prisma.ingredient.updateMany.mock.calls[0][0].data.providerData
        .agentWorkObject,
    ).toEqual({
      threadId: scope.threadId,
      kind: 'script',
      title: 'Draft',
      reviewStatus: 'pending',
    });
    expect(executions.cancelExecution).toHaveBeenCalledWith(
      'execution-A',
      'org-1',
    );
  });

  it('keeps a review that settles before its queue acknowledgement', async () => {
    ingredient.providerData = {
      agentWorkObject: {
        threadId: scope.threadId,
        kind: 'script',
        title: 'Script',
        reviewStatus: 'passed',
      },
    };
    await expect(
      service.linkReviewExecution(scope, 'work-1', 'token-1', 'execution-1'),
    ).resolves.toBeUndefined();
    expect(prisma.ingredient.updateMany).not.toHaveBeenCalled();
  });

  it('redirects an image quote to priced generation before publishing an ordinary input card', async () => {
    await expect(
      service.requestInput(
        {
          requestId: 'image-quote',
          title: 'One square image',
          prompt: 'Generate one image for 2 GEN?',
          options: [
            { id: 'approve_and_generate', label: 'Approve and generate' },
            { id: 'cancel', label: 'Cancel' },
          ],
        },
        context as never,
      ),
    ).rejects.toThrow('priced approval card');
    expect(publisher.publishInputRequest).not.toHaveBeenCalled();
    await service.requestInput(
      {
        requestId: 'format',
        title: 'Image format',
        prompt: 'Choose the image format',
        options: [
          { id: 'square', label: 'Square' },
          { id: 'portrait', label: 'Portrait' },
        ],
      },
      context as never,
    );
    expect(publisher.publishInputRequest).toHaveBeenCalledOnce();
  });

  it.each([
    { allowFreeText: false, isMultiSelect: true, maxSelections: 2 },
    { allowFreeText: true, isMultiSelect: false },
  ])('threads question settings to the publisher %j', async (settings) => {
    await service.requestInput(
      {
        requestId: 'ask-1',
        title: 'Goals',
        prompt: 'Choose goals',
        options: [
          { id: 'awareness', label: 'Awareness' },
          { id: 'sales', label: 'Sales' },
        ],
        ...settings,
      },
      context as never,
    );
    expect(publisher.publishInputRequest).toHaveBeenCalledWith(
      expect.objectContaining(settings),
    );
  });

  describe('in-flow brand context cards', () => {
    const card = {
      requestId: 'brand_context:offer',
      title: 'Offer',
      prompt: 'So calls to action point at what you sell.',
      allowFreeText: false,
      options: [
        { id: 'products', label: 'Products' },
        { id: 'skip', label: 'Skip' },
      ],
    };

    it('validates and records the ask before showing the card', async () => {
      prisma.agentThread.findFirst.mockResolvedValue({ source: 'agent' });
      brandContextAsks.recordAsk.mockResolvedValue(true);
      await service.requestInput(card, context as never);
      expect(brandContextAsks.recordAsk).toHaveBeenCalledWith(
        {
          allowFreeText: false,
          isMultiSelect: false,
          maxSelections: undefined,
          options: card.options,
          requestId: 'brand_context:offer',
        },
        scope,
      );
      expect(
        brandContextAsks.recordAsk.mock.invocationCallOrder[0],
      ).toBeLessThan(
        publisher.publishInputRequest.mock.invocationCallOrder[0] ?? 0,
      );
    });

    it('never shows a card the server refused', async () => {
      prisma.agentThread.findFirst.mockResolvedValue({ source: 'agent' });
      brandContextAsks.recordAsk.mockRejectedValue(
        new Error('Do not ask for this brand context now.'),
      );
      await expect(
        service.requestInput(card, context as never),
      ).rejects.toThrow('Do not ask');
      expect(publisher.publishInputRequest).not.toHaveBeenCalled();
    });
  });

  it('defaults to free text and a single selection', async () => {
    await service.requestInput(
      {
        requestId: 'ask-1',
        title: 'Goals',
        prompt: 'Choose',
        options: [{ id: 'skip', label: 'Skip' }],
      },
      context as never,
    );
    expect(publisher.publishInputRequest).toHaveBeenCalledWith(
      expect.objectContaining({ allowFreeText: true, isMultiSelect: false }),
    );
  });

  it.each([
    { maxSelections: 0, isMultiSelect: true },
    { maxSelections: 3, isMultiSelect: true },
    { maxSelections: 1 },
    { allowFreeText: 'false' },
    { isMultiSelect: 1 },
  ])('rejects invalid question settings %j', async (settings) => {
    await expect(
      service.requestInput(
        {
          requestId: 'ask-1',
          title: 'Goals',
          prompt: 'Choose',
          options: [
            { id: 'a', label: 'A' },
            { id: 'b', label: 'B' },
          ],
          ...settings,
        },
        context as never,
      ),
    ).rejects.toThrow();
    expect(publisher.publishInputRequest).not.toHaveBeenCalled();
  });

  it.each([0, 10])('rejects %i choices before publishing', async (count) => {
    await expect(
      service.requestInput(
        {
          requestId: 'ask-1',
          title: 'Format',
          prompt: 'Pick a format',
          options: Array.from({ length: count }, (_, index) => ({
            id: String(index),
            label: String(index),
          })),
        },
        context as never,
      ),
    ).rejects.toThrow('nine');
    expect(publisher.publishInputRequest).not.toHaveBeenCalled();
  });

  it('publishes batched multi-question prompts with dismissible flag and derived first-question summary', async () => {
    await service.requestInput(
      {
        dismissible: true,
        questions: [
          {
            header: 'Aspect ratio',
            id: 'aspect',
            options: [
              { id: '9:16', label: '9:16 vertical' },
              { id: '16:9', label: '16:9 landscape' },
            ],
            prompt: 'Which aspect ratio should this video use?',
            recommendedOptionId: '9:16',
          },
          {
            header: 'Duration',
            id: 'duration',
            options: [
              { id: '6s', label: '6 seconds' },
              { id: '12s', label: '12 seconds' },
            ],
            prompt: 'How long should the clip be?',
          },
        ],
        requestId: 'video-brief-1',
        title: 'Video setup',
      },
      context as never,
    );

    expect(publisher.publishInputRequest).toHaveBeenCalledWith(
      expect.objectContaining({
        allowFreeText: true,
        dismissible: true,
        inputRequestId: 'video-brief-1',
        options: [
          { id: '9:16', label: '9:16 vertical' },
          { id: '16:9', label: '16:9 landscape' },
        ],
        prompt: 'Which aspect ratio should this video use?',
        questions: [
          expect.objectContaining({
            header: 'Aspect ratio',
            id: 'aspect',
            recommendedOptionId: '9:16',
          }),
          expect.objectContaining({
            header: 'Duration',
            id: 'duration',
          }),
        ],
        recommendedOptionId: '9:16',
        title: 'Video setup',
      }),
    );
  });

  it('rejects duplicate question ids and nested image approval quotes in batched questions', async () => {
    await expect(
      service.requestInput(
        {
          questions: [
            {
              id: 'dup',
              options: [{ id: 'a', label: 'A' }],
              prompt: 'First?',
            },
            {
              id: 'dup',
              options: [{ id: 'b', label: 'B' }],
              prompt: 'Second?',
            },
          ],
          requestId: 'dup-batch',
          title: 'Batch',
        },
        context as never,
      ),
    ).rejects.toThrow('uniquely identified questions');

    await expect(
      service.requestInput(
        {
          questions: [
            {
              id: 'quote',
              options: [
                { id: 'approve_and_generate', label: 'Approve and generate' },
                { id: 'cancel', label: 'Cancel' },
              ],
              prompt: 'Generate one image for 2 GEN?',
              title: 'One square image',
            },
          ],
          requestId: 'nested-quote',
          title: 'Batch',
        },
        context as never,
      ),
    ).rejects.toThrow('priced approval card');
    expect(publisher.publishInputRequest).not.toHaveBeenCalled();
  });

  describe('questions announced outside the web app', () => {
    const address = {
      kind: 'asked',
      organizationId: scope.organizationId,
      runId: 'run-1',
      threadId: scope.threadId,
      userId: scope.userId,
    };
    const sourceIngest = { ingest: vi.fn() };
    let heard: unknown[];
    let announcing: AgentWorkObjectService;
    beforeEach(() => {
      heard = [];
      const events = new EventEmitter2();
      events.on(AGENT_RUN_REPLY_EVENT, (event) => heard.push(event));
      announcing = new AgentWorkObjectService(
        prisma as never,
        publisher as never,
        scorer as never,
        executions as never,
        sourceIngest as never,
        brandContextAsks as never,
        events,
      );
    });

    const ask = (params: Record<string, unknown>) =>
      announcing.requestInput(
        { requestId: 'ask-1', title: 'Setup', ...params },
        { ...context, runId: 'run-1' } as never,
      );
    const options = [
      { id: 'a', label: 'A' },
      { id: 'b', label: 'B' },
    ];

    it.each([
      { options, prompt: 'Which?' },
      { questions: [{ id: 'one', options, prompt: 'Which?' }] },
    ])('offers the options of a single question %j', async (params) => {
      await ask(params);
      expect(heard).toEqual([
        {
          ...address,
          options,
          prompt: 'Which?',
          requestId: 'ask-1',
          title: 'Setup',
        },
      ]);
    });

    it.each([
      [undefined, 'First?\n- A\n- B\n\nSecond?\n- A\n- B'],
      ['Two things', 'Two things\n\nFirst?\n- A\n- B\n\nSecond?\n- A\n- B'],
    ])(
      'asks several questions once each, answered in writing (summary %j)',
      async (prompt, expected) => {
        await ask({
          prompt,
          questions: [
            { id: 'one', options, prompt: 'First?' },
            { id: 'two', options, prompt: 'Second?' },
          ],
        });
        expect(heard).toEqual([
          {
            ...address,
            options: [],
            prompt: expected,
            requestId: 'ask-1',
            title: 'Setup',
          },
        ]);
      },
    );

    it('asks what to do with a source that could not be imported', async () => {
      sourceIngest.ingest.mockRejectedValue(new Error('Video is private.'));
      await announcing.ingest({ url: 'https://example.com/video' }, {
        ...context,
        runId: 'run-1',
      } as never);
      expect(heard).toEqual([
        {
          ...address,
          options: [{ id: 'retry', label: 'Retry this source' }],
          prompt: 'Video is private. Retry this source or paste another URL.',
          requestId: 'source-retry:thread-1:run-1',
          title: 'Source needs attention',
        },
      ]);
    });

    it('asks nothing when the card could not be shown', async () => {
      publisher.publishInputRequest.mockRejectedValue(new Error('down'));
      await expect(ask({ options, prompt: 'Which?' })).rejects.toThrow('down');
      expect(heard).toEqual([]);
    });
  });
});
