import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import {
  IN_APP_CALLERS,
  OUTSIDE_CALLERS,
} from '@api/action-origin/youtube-app-only.testing';
import { INSIGHT_GENERATION_ACTION_IDS } from '@api/collections/insights/services/insight-generation-workflow-definition';
import { InsightsService } from '@api/collections/insights/services/insights.service';
import type { ModelsService } from '@api/collections/models/services/models.service';
import type { LlmDispatcherService } from '@api/services/integrations/llm/llm-dispatcher.service';
import { LlmStructuredOutputError } from '@api/services/integrations/llm/llm-structured-output.error';
import { getActionDefinition } from '@genfeedai/actions';
import { Timeframe, YOUTUBE_APP_ONLY_MESSAGE } from '@genfeedai/contracts';
import { compileActionContract } from '@genfeedai/workflows/engine';
import { createMockLogger, type MockLogger } from '@libs/logger/logger.mock';
import { runWithBrandLimit } from '@libs/prisma/brand-limit.context';
import { asPrismaService } from '@libs/prisma/prisma.mock';

type MockInsightDelegate = {
  count: ReturnType<typeof vi.fn>;
  createMany: ReturnType<typeof vi.fn>;
  findMany: ReturnType<typeof vi.fn>;
  findFirst: ReturnType<typeof vi.fn>;
  update: ReturnType<typeof vi.fn>;
};

type WorkflowActionHandler = (context: {
  provenance?: { executionId: string };
  input: Record<string, unknown>;
}) => Promise<unknown> | unknown;

const contractFor = (actionId: string) =>
  compileActionContract(actionId, getActionDefinition(actionId) as never);
const PROVENANCE = {
  nodeId: 'node',
  runId: 'run',
  workflowId: 'workflow',
  workflowVersionId: 'version',
};

describe('InsightsService', () => {
  let service: InsightsService;
  let delegate: MockInsightDelegate;
  let forecastDelegate: { findMany: ReturnType<typeof vi.fn> };
  let llmDispatcherService: {
    completeStructured: ReturnType<typeof vi.fn>;
  };
  let logger: MockLogger;
  let workflowActions: Map<string, WorkflowActionHandler>;
  let canStartWork: ReturnType<typeof vi.fn>;
  let modelsService: { findOne: ReturnType<typeof vi.fn> };
  let queueSystemWorkflow: ReturnType<typeof vi.fn>;

  const existing = {
    data: { forecast: { value: 42 }, isRead: false },
    id: 'insight-1',
    isDeleted: false,
    organizationId: 'org-1',
  };

  let youtubeSources: Record<
    'contentPerformance' | 'credential' | 'post' | 'sourcePost',
    { findFirst: ReturnType<typeof vi.fn> }
  >;

  beforeEach(() => {
    const noRow = () => ({ findFirst: vi.fn().mockResolvedValue(null) });
    youtubeSources = {
      contentPerformance: noRow(),
      credential: noRow(),
      post: noRow(),
      sourcePost: noRow(),
    };
    canStartWork = vi.fn().mockResolvedValue(true);
    queueSystemWorkflow = vi.fn();
    delegate = {
      count: vi.fn().mockResolvedValue(0),
      createMany: vi.fn().mockResolvedValue({ count: 1 }),
      findMany: vi.fn().mockResolvedValue([]),
      findFirst: vi.fn().mockResolvedValue(existing),
      update: vi.fn().mockImplementation(({ data }) => ({
        ...existing,
        isDismissed: false,
        isRead: false,
        ...data,
      })),
    };
    llmDispatcherService = {
      completeStructured: vi.fn().mockResolvedValue({
        insights: [
          {
            actionableSteps: ['Publish the follow-up'],
            confidence: 82,
            description: 'The current series is gaining momentum.',
            impact: 'high',
            relatedMetrics: ['reach'],
            title: 'Continue the series',
            type: 'opportunity',
          },
        ],
      }),
    };
    forecastDelegate = {
      findMany: vi.fn().mockResolvedValue([]),
    };
    logger = createMockLogger();
    workflowActions = new Map();
    modelsService = {
      findOne: vi.fn().mockResolvedValue({
        cost: 1,
        inputCostPerMillionTokens: 3,
        outputCostPerMillionTokens: 15,
        pricingType: 'per-token',
      }),
    };

    service = new InsightsService(
      asPrismaService({
        forecast: forecastDelegate,
        insight: delegate,
        ...youtubeSources,
      }),
      logger,
      modelsService as unknown as ModelsService,
      llmDispatcherService as unknown as LlmDispatcherService,
      { queueSystemWorkflow } as never,
      {
        registerAction: vi.fn(
          (actionId: string, handler: WorkflowActionHandler) => {
            workflowActions.set(actionId, handler);
          },
        ),
        registerWorkflow: vi.fn(),
      } as never,
      { canStartWork } as never,
    );
    service.onModuleInit();
  });

  it('keeps saved insights readable without enqueueing new work when Analytics is disabled or unavailable', async () => {
    canStartWork.mockResolvedValue(false);
    await service.getInsights('org-1', 5);
    await service.enqueueInsightGenerationIfNeeded('org-1', 5);
    expect(delegate.findMany).toHaveBeenCalled();
    expect(canStartWork).toHaveBeenCalledWith('org-1', 'analytics');
    expect(queueSystemWorkflow).not.toHaveBeenCalled();
    expect(delegate.count).not.toHaveBeenCalled();
    expect(llmDispatcherService.completeStructured).not.toHaveBeenCalled();
  });

  it('admits an automatic fill before enqueueing it', async () => {
    await service.enqueueInsightGenerationIfNeeded('org-1', 5);
    expect(canStartWork).toHaveBeenCalledWith('org-1', 'analytics');
    expect(queueSystemWorkflow).toHaveBeenCalledTimes(1);
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('getInsights', () => {
    it('reads a capped active window from typed columns and does not generate', async () => {
      const storedInsight = {
        ...existing,
        category: 'opportunity',
        expiresAt: new Date('2026-08-20T00:00:00.000Z'),
        isDismissed: false,
        isRead: false,
        data: {
          confidence: 75,
          description: 'Stored insight',
          impact: 'medium',
          title: 'Stored insight',
        },
      };
      delegate.findMany.mockResolvedValue([storedInsight]);

      const result = await service.getInsights('org-1', 2);

      expect(delegate.findMany).toHaveBeenCalledWith({
        orderBy: { createdAt: 'desc' },
        take: 2,
        where: expect.objectContaining({
          isDeleted: false,
          isDismissed: false,
          isRead: false,
          organizationId: 'org-1',
        }),
      });
      expect(llmDispatcherService.completeStructured).not.toHaveBeenCalled();
      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        category: 'opportunity',
        isRead: false,
        title: 'Stored insight',
      });
    });

    it('returns an empty recoverable read when nothing is stored', async () => {
      await expect(service.getInsights('org-1', 5)).resolves.toEqual([]);
      expect(llmDispatcherService.completeStructured).not.toHaveBeenCalled();
    });
  });

  describe('needsInsightGeneration', () => {
    it('counts active rows instead of loading the full history', async () => {
      delegate.count.mockResolvedValue(1);

      await expect(service.needsInsightGeneration('org-1', 5)).resolves.toBe(
        true,
      );
      expect(delegate.count).toHaveBeenCalledWith({
        where: expect.objectContaining({
          isDeleted: false,
          isDismissed: false,
          isRead: false,
          organizationId: 'org-1',
        }),
      });
      expect(delegate.findMany).not.toHaveBeenCalled();
    });
  });

  describe('insight generation workflow actions', () => {
    it('loads only stable JSON identifiers into workflow state', async () => {
      delegate.findMany.mockResolvedValue([
        { id: 'insight-1' },
        { id: 'insight-2' },
      ]);
      const load = workflowActions.get(INSIGHT_GENERATION_ACTION_IDS.LOAD);

      await expect(
        load?.({ input: { request: { limit: 5, organizationId: 'org-1' } } }),
      ).resolves.toEqual({
        existingIds: ['insight-1', 'insight-2'],
        missingCount: 3,
        organizationId: 'org-1',
      });
      expect(delegate.findMany).toHaveBeenCalledWith(
        expect.objectContaining({ select: { id: true }, take: 5 }),
      );
    });

    it('keeps the YouTube exclusion within the action contracts', async () => {
      delegate.findMany.mockResolvedValue([]);
      const request = {
        isYoutubeExcluded: true,
        limit: 1,
        organizationId: 'org-1',
      };
      const load = contractFor(INSIGHT_GENERATION_ACTION_IDS.LOAD);
      load.validateInput({ request }, PROVENANCE);

      const loaded = await workflowActions.get(
        INSIGHT_GENERATION_ACTION_IDS.LOAD,
      )?.({ input: { request } });

      expect(loaded).toMatchObject({ isYoutubeExcluded: true });
      load.validateOutput(loaded, PROVENANCE);
      expect(() =>
        contractFor(INSIGHT_GENERATION_ACTION_IDS.GENERATE).validateInput(
          { plan: loaded },
          PROVENANCE,
        ),
      ).not.toThrow();
    });

    const plan = {
      existingIds: ['insight-1'],
      missingCount: 2,
      organizationId: 'org-1',
    };

    it('rejects a malformed batch before saving any draft', async () => {
      const persist = workflowActions.get(
        INSIGHT_GENERATION_ACTION_IDS.PERSIST,
      );
      const generate = workflowActions.get(
        INSIGHT_GENERATION_ACTION_IDS.GENERATE,
      );
      const generated = (await generate?.({ input: { plan } })) as {
        drafts: unknown[];
      };
      await expect(
        persist?.({
          input: {
            plan,
            generated: { drafts: [...generated.drafts, { category: 'tip' }] },
          },
          provenance: { executionId: 'run-1' },
        }),
      ).rejects.toBeInstanceOf(LlmStructuredOutputError);
      expect(delegate.createMany).not.toHaveBeenCalled();
    });

    it('keeps stable insight ids on replay and separates executions', async () => {
      const persist = workflowActions.get(
        INSIGHT_GENERATION_ACTION_IDS.PERSIST,
      );
      const generate = workflowActions.get(
        INSIGHT_GENERATION_ACTION_IDS.GENERATE,
      );
      const generated = await generate?.({ input: { plan } });
      const stored = new Set<string>();
      delegate.createMany.mockImplementation(({ data, skipDuplicates }) => {
        const before = stored.size;
        for (const row of data) {
          expect(row).toMatchObject({
            organizationId: 'org-1',
            isDismissed: false,
            isRead: false,
          });
          if (!skipDuplicates && stored.has(row.id))
            throw new Error('duplicate');
          stored.add(row.id);
        }
        return { count: stored.size - before };
      });
      const save = (executionId: string) =>
        persist?.({
          input: { plan, generated },
          provenance: { executionId },
        });
      const first = await save('run-1');
      expect(first).toEqual({
        insightIds: ['insight-1', ...stored],
        persisted: 1,
      });
      expect(await save('run-1')).toEqual({
        insightIds: ['insight-1', ...stored],
        persisted: 0,
      });
      expect(stored.size).toBe(1);
      await save('run-2');
      expect(stored.size).toBe(2);
    });
  });

  describe('update', () => {
    it('merges isRead into the data blob while preserving other keys', async () => {
      await service.update('insight-1', 'org-1', { isRead: true });

      expect(delegate.update).toHaveBeenCalledWith({
        data: {
          data: { forecast: { value: 42 }, isRead: true },
          isRead: true,
        },
        where: {
          id: 'insight-1',
          isDeleted: false,
          organizationId: 'org-1',
        },
      });
    });

    it('merges isDismissed into the data blob', async () => {
      await service.update('insight-1', 'org-1', { isDismissed: true });

      expect(delegate.update).toHaveBeenCalledWith({
        data: {
          data: { forecast: { value: 42 }, isDismissed: true, isRead: false },
          isDismissed: true,
        },
        where: {
          id: 'insight-1',
          isDeleted: false,
          organizationId: 'org-1',
        },
      });
    });

    it('applies both flags at once', async () => {
      await service.update('insight-1', 'org-1', {
        isDismissed: true,
        isRead: true,
      });

      expect(delegate.update).toHaveBeenCalledWith({
        data: {
          data: { forecast: { value: 42 }, isDismissed: true, isRead: true },
          isDismissed: true,
          isRead: true,
        },
        where: {
          id: 'insight-1',
          isDeleted: false,
          organizationId: 'org-1',
        },
      });
    });

    it('throws when the insight is not found', async () => {
      delegate.findFirst.mockResolvedValue(null);

      await expect(
        service.update('missing', 'org-1', { isRead: true }),
      ).rejects.toThrow('Insight not found');
    });
  });

  describe('getForecast', () => {
    const futureDate = new Date(Date.now() + 60 * 60 * 1000).toISOString();

    const makeForecastRow = (
      id: string,
      data: Record<string, unknown>,
    ): Record<string, unknown> => ({
      createdAt: new Date('2026-07-15T00:00:00.000Z'),
      data,
      id,
      isDeleted: false,
      organizationId: 'org-1',
    });

    it('reads the forecast table once for all requested metrics', async () => {
      forecastDelegate.findMany.mockResolvedValue([
        makeForecastRow('forecast-engagement', {
          data: { value: 1 },
          metric: 'engagement',
          period: Timeframe.D30,
          validUntil: futureDate,
        }),
        makeForecastRow('forecast-followers', {
          data: { value: 2 },
          metric: 'followers',
          period: Timeframe.D30,
          validUntil: futureDate,
        }),
      ]);

      const result = await service.getForecast(
        { metrics: ['engagement', 'followers'], period: Timeframe.D30 },
        'org-1',
      );

      expect(forecastDelegate.findMany).toHaveBeenCalledTimes(1);
      expect(forecastDelegate.findMany).toHaveBeenCalledWith({
        where: {
          AND: [
            {
              OR: [
                { data: { equals: 'engagement', path: ['metric'] } },
                { data: { equals: 'followers', path: ['metric'] } },
              ],
            },
            { data: { equals: Timeframe.D30, path: ['period'] } },
            {
              data: {
                gt: expect.any(String),
                path: ['validUntil'],
              },
            },
          ],
          isDeleted: false,
          organizationId: 'org-1',
        },
      });
      expect(result).toHaveLength(2);
      expect(result.map((forecast) => forecast.id)).toEqual([
        'forecast-engagement',
        'forecast-followers',
      ]);
    });

    it('keeps the first stored row when a metric has duplicates', async () => {
      forecastDelegate.findMany.mockResolvedValue([
        makeForecastRow('forecast-first', {
          metric: 'engagement',
          period: Timeframe.D30,
          validUntil: futureDate,
        }),
        makeForecastRow('forecast-second', {
          metric: 'engagement',
          period: Timeframe.D30,
          validUntil: futureDate,
        }),
      ]);

      const result = await service.getForecast(
        { metrics: ['engagement'], period: Timeframe.D30 },
        'org-1',
      );

      expect(result.map((forecast) => forecast.id)).toEqual(['forecast-first']);
    });

    it('falls through when the database finds no valid row', async () => {
      forecastDelegate.findMany.mockResolvedValue([]);

      await expect(
        service.getForecast(
          { metrics: ['engagement'], period: Timeframe.D30 },
          'org-1',
        ),
      ).rejects.toThrow('Insufficient data');
      expect(forecastDelegate.findMany).toHaveBeenCalledTimes(1);
    });

    it('falls through to generation when no stored forecast matches', async () => {
      forecastDelegate.findMany.mockResolvedValue([]);

      await expect(
        service.getForecast(
          { metrics: ['engagement'], period: Timeframe.D30 },
          'org-1',
        ),
      ).rejects.toThrow(
        'Insufficient data: real value for metric "engagement"',
      );
    });
  });

  describe('structured output', () => {
    const generate = () =>
      workflowActions.get(INSIGHT_GENERATION_ACTION_IDS.GENERATE);

    it('asks for the insight schema and maps the validated drafts', async () => {
      await expect(
        generate()?.({
          input: {
            plan: {
              existingIds: [],
              missingCount: 1,
              organizationId: 'org-1',
            },
          },
        }),
      ).resolves.toEqual({
        drafts: [
          {
            actionableSteps: ['Publish the follow-up'],
            category: 'opportunity',
            confidence: 82,
            description: 'The current series is gaining momentum.',
            impact: 'high',
            isDismissed: false,
            isRead: false,
            relatedMetrics: ['reach'],
            title: 'Continue the series',
          },
        ],
      });

      expect(llmDispatcherService.completeStructured).toHaveBeenCalledWith(
        expect.objectContaining({ schemaName: 'generated_insights' }),
        'org-1',
      );
    });

    it.each([1, 15, 50])(
      'returns all %i drafts from a model that thinks before it writes',
      async (missingCount) => {
        const insight = {
          actionableSteps: Array.from({ length: 3 }, () => 'Step. '.repeat(12)),
          confidence: 82,
          description: 'What changed. '.repeat(20),
          impact: 'high',
          relatedMetrics: ['reach', 'engagement rate'],
          title: 'Continue the series that is gaining momentum',
          type: 'opportunity',
        };
        const insights = Array.from({ length: missingCount }, () => insight);
        const thinkingTokens = 2000;
        const answerTokens = Math.ceil(JSON.stringify({ insights }).length / 4);
        llmDispatcherService.completeStructured.mockImplementation(
          async ({ max_tokens }: { max_tokens: number }) => {
            if (max_tokens < thinkingTokens + answerTokens) {
              throw new LlmStructuredOutputError('generated_insights', [
                {
                  code: 'invalid_json',
                  message: 'Model output was not a JSON document',
                  path: '',
                },
              ]);
            }
            return { insights };
          },
        );

        const result = (await generate()?.({
          input: {
            plan: { existingIds: [], missingCount, organizationId: 'org-1' },
          },
        })) as { drafts: unknown[] };

        expect(result.drafts).toHaveLength(missingCount);
      },
    );

    it('stops telling the model to return only JSON', async () => {
      await generate()?.({
        input: {
          plan: { existingIds: [], missingCount: 1, organizationId: 'org-1' },
        },
      });

      const [params] = llmDispatcherService.completeStructured.mock
        .calls[0] as [{ messages: Array<{ content: string }> }];
      expect(params.messages[0].content).not.toContain('valid JSON');
    });

    it('surfaces the typed error rather than reporting a provider outage', async () => {
      const error = new LlmStructuredOutputError('generated_insights', [
        {
          code: 'invalid_value',
          message: 'Invalid option',
          path: 'insights.0.impact',
        },
      ]);
      llmDispatcherService.completeStructured.mockRejectedValue(error);

      await expect(
        generate()?.({
          input: {
            plan: {
              existingIds: [],
              missingCount: 1,
              organizationId: 'org-1',
            },
          },
        }),
      ).rejects.toBe(error);
    });

    it('reports a provider failure as a 503 the caller can retry', async () => {
      llmDispatcherService.completeStructured.mockRejectedValue(
        new Error('gateway timeout'),
      );

      await expect(
        generate()?.({
          input: {
            plan: {
              existingIds: [],
              missingCount: 1,
              organizationId: 'org-1',
            },
          },
        }),
      ).rejects.toMatchObject({ status: 503 });
    });
  });

  describe('settled billing', () => {
    it('bills the charge the provider reported, not the token estimate', async () => {
      llmDispatcherService.completeStructured.mockImplementation(
        async (params: { onAttempt: (response: unknown) => Promise<void> }) => {
          await params.onAttempt({
            choices: [{ message: { content: '{"score":70}' } }],
            usage: { completion_tokens: 40, cost: 0.05, prompt_tokens: 900 },
          });
          return {
            estimatedReach: { max: 2000, min: 500 },
            factors: [],
            probability: 12,
            recommendations: [],
            score: 70,
          };
        },
      );
      const billed: number[] = [];

      await service.predictViral(
        { content: 'Launch day thread', contentType: 'caption' },
        'org-1',
        (amount) => billed.push(amount),
      );

      expect(billed).toEqual([10]);
    });
  });

  describe('YouTube outside the app', () => {
    const insight = (id: string, description: string) => ({
      ...existing,
      data: { description, isRead: false },
      id,
    });

    it.each(OUTSIDE_CALLERS)(
      'hides insights that name YouTube from %s and still fills the page',
      async (_caller, origin) => {
        const rows = [
          insight('a', 'YouTube views rose 40%'),
          insight('b', 'Reels are up'),
          insight('c', 'Threads are up'),
        ];
        delegate.findMany.mockImplementation(async ({ take }) =>
          rows.slice(0, take),
        );
        const result = await runWithActionOrigin(origin, () =>
          service.getInsights('org-1', 2),
        );
        expect(result.map(({ id }) => id)).toEqual(['b', 'c']);
      },
    );

    it.each(IN_APP_CALLERS)(
      'shows insights that name YouTube to %s',
      async (_caller, origin) => {
        delegate.findMany.mockResolvedValue([
          insight('a', 'YouTube views rose 40%'),
        ]);
        const result = await runWithActionOrigin(origin, () =>
          service.getInsights('org-1', 2),
        );
        expect(result).toHaveLength(1);
      },
    );

    describe('once the organization has YouTube history', () => {
      const outside = <T>(run: () => Promise<T>) =>
        runWithActionOrigin(OUTSIDE_CALLERS[0][1], run);

      beforeEach(() => {
        youtubeSources.credential.findFirst.mockResolvedValue({ id: 'c-1' });
      });

      it('generates a separate set without YouTube for an outside caller', async () => {
        await outside(() =>
          service.enqueueInsightGenerationIfNeeded('org-1', 1),
        );
        const [{ inputValues }, jobId] = queueSystemWorkflow.mock.calls[0];
        expect(jobId).toBe('insight-generate-org-1-no-youtube');

        // The queued job has no caller of its own.
        const run = (id: string, input: Record<string, unknown>) =>
          workflowActions.get(id)?.({
            input,
            provenance: { executionId: 'run-1' },
          } as never);
        const plan = await run(INSIGHT_GENERATION_ACTION_IDS.LOAD, inputValues);
        const generated = await run(INSIGHT_GENERATION_ACTION_IDS.GENERATE, {
          plan,
        });
        await run(INSIGHT_GENERATION_ACTION_IDS.PERSIST, { generated, plan });
        const [{ data }] = delegate.createMany.mock.calls[0];
        expect(data).toEqual([
          expect.objectContaining({
            data: expect.objectContaining({ isFromOutsideApp: true }),
          }),
        ]);
      });

      it('leaves the job and the rows of the app as they are', async () => {
        await runWithActionOrigin(IN_APP_CALLERS[0][1], () =>
          service.enqueueInsightGenerationIfNeeded('org-1', 1),
        );
        expect(queueSystemWorkflow.mock.calls[0][0].inputValues).toEqual({
          request: { limit: 1, organizationId: 'org-1' },
        });
        expect(queueSystemWorkflow.mock.calls[0][1]).toBe(
          'insight-generate-org-1',
        );
      });

      it('refuses an outside caller an insight of unknown sources', async () => {
        delegate.findFirst.mockResolvedValue(insight('a', 'Views rose 40%'));
        await expect(
          outside(() => service.update('a', 'org-1', { isRead: true })),
        ).rejects.toThrow(YOUTUBE_APP_ONLY_MESSAGE);
        expect(delegate.update).not.toHaveBeenCalled();
      });
    });

    it('refuses to change or return a YouTube insight outside the app', async () => {
      delegate.findFirst.mockResolvedValue(
        insight('a', 'YouTube views rose 40%'),
      );
      await expect(
        runWithActionOrigin(OUTSIDE_CALLERS[0][1], () =>
          service.update('a', 'org-1', { isRead: true }),
        ),
      ).rejects.toThrow(YOUTUBE_APP_ONLY_MESSAGE);
      expect(delegate.update).not.toHaveBeenCalled();
    });
  });

  describe('a brand-limited request', () => {
    const limited = <T>(work: () => Promise<T>): Promise<T> =>
      runWithBrandLimit(['brand-1'], work);

    it('reads no stored insight and queues no organization-wide fill', async () => {
      delegate.findMany.mockResolvedValue([existing]);

      await expect(
        limited(() => service.getInsights('org-1', 5)),
      ).resolves.toEqual([]);
      await limited(() => service.enqueueInsightGenerationIfNeeded('org-1', 5));

      expect(queueSystemWorkflow).not.toHaveBeenCalled();
    });

    it('is refused a stored forecast', async () => {
      forecastDelegate.findMany.mockResolvedValue([
        {
          data: {
            metric: 'engagement',
            period: Timeframe.D30,
            validUntil: new Date(Date.now() + 60_000).toISOString(),
          },
          id: 'forecast-1',
          organizationId: 'org-1',
        },
      ]);

      await expect(
        limited(() =>
          service.getForecast(
            { metrics: ['engagement'], period: Timeframe.D30 },
            'org-1',
          ),
        ),
      ).rejects.toThrow('This covers the whole organization');
    });

    it('cannot change a stored insight', async () => {
      delegate.findFirst.mockResolvedValue(existing);

      await expect(
        limited(() =>
          service.update('insight-1', 'org-1', { isDismissed: true }),
        ),
      ).rejects.toThrow('This covers the whole organization');
      expect(delegate.update).not.toHaveBeenCalled();
    });
  });
});
