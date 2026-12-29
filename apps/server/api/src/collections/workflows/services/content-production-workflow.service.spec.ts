import {
  AUTOMATION_CHILD_WORKFLOWS,
  AUTOMATION_WORKFLOW_IDS,
} from '@api/collections/workflows/services/automation-workflow-definitions';
import { ContentProductionWorkflowService } from '@api/collections/workflows/services/content-production-workflow.service';
import { actionContractFor } from '@api/shared/testing/action-contract.fixture';
import { getActionDefinition } from '@genfeedai/actions';
import { ContentPlanStatus, PersonaContentFormat } from '@genfeedai/contracts';
import {
  buildActionExecutionInput,
  compileActionContract,
} from '@genfeedai/workflows/engine';
import { describe, expect, it, vi } from 'vitest';

describe('ContentProductionWorkflowService.discoverContentPipelinePersonas', () => {
  it('emits discovery output the closed contract accepts, with and without the lock', async () => {
    const prisma = {
      persona: {
        findMany: vi.fn().mockResolvedValue([
          {
            _count: { credentials: 1 },
            brandId: null,
            config: {},
            id: 'persona-1',
            label: 'Founder',
            organizationId: 'org-1',
            userId: 'user-1',
          },
        ]),
      },
    };
    const service = new ContentProductionWorkflowService(
      {} as never,
      {} as never,
      {} as never,
      prisma as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const action = getActionDefinition(
      'content.production.autopilot.discover-personas',
    );
    const contract = compileActionContract(
      'content.production.autopilot.discover-personas',
      {
        inputSchema: (action?.inputSchema ?? {}) as Readonly<
          Record<string, unknown>
        >,
        outputSchema: (action?.outputSchema ?? {}) as Readonly<
          Record<string, unknown>
        >,
      },
    );
    const provenance = {
      nodeId: 'discover-personas',
      runId: 'run',
      workflowId: 'workflow',
      workflowVersionId: 'v1',
    };

    const acquired = await service.discoverContentPipelinePersonas('org-1', {
      state: { acquired: true },
    });
    const unacquired = await service.discoverContentPipelinePersonas('org-1', {
      state: { acquired: false },
    });

    expect(acquired.items).toHaveLength(1);
    expect(unacquired).toEqual({
      baseInput: { organizationId: 'org-1' },
      items: [],
    });
    expect(() => contract.validateOutput(acquired, provenance)).not.toThrow();
    expect(() => contract.validateOutput(unacquired, provenance)).not.toThrow();
  });
});

describe('ContentProductionWorkflowService.discoverContentEngineBrands', () => {
  const optedIn = {
    autoPublish: { enabled: true },
    strategy: { contentTypes: ['post'] },
  };

  it('plans only opted-in brands whose current plan period has ended', async () => {
    const now = Date.now();
    const brandsService = {
      findForOrganization: vi.fn().mockResolvedValue([
        { agentConfig: optedIn, id: 'open-plan', isActive: true },
        { agentConfig: optedIn, id: 'ended-plan', isActive: true },
        { agentConfig: optedIn, id: 'no-plan', isActive: true, userId: 'u' },
        { agentConfig: {}, id: 'not-opted-in', isActive: true },
        { agentConfig: optedIn, id: 'inactive', isActive: false },
      ]),
    };
    const findMany = vi.fn().mockResolvedValue([
      {
        brandId: 'open-plan',
        config: { periodEnd: new Date(now + 60_000).toISOString() },
      },
      {
        brandId: 'ended-plan',
        config: { periodEnd: new Date(now - 60_000).toISOString() },
      },
    ]);
    const service = new ContentProductionWorkflowService(
      brandsService as never,
      {} as never,
      {} as never,
      { contentPlan: { findMany } } as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );

    const result = await service.discoverContentEngineBrands('org-1', {
      state: { acquired: true },
    });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          brandId: { in: ['open-plan', 'ended-plan', 'no-plan'] },
          isDeleted: false,
          organizationId: 'org-1',
        }),
      }),
    );
    expect(
      (result.items as Array<{ id: string }>).map((item) => item.id),
    ).toEqual(['ended-plan', 'no-plan']);
    expect(result.skipped).toBe(3);
  });

  describe('with a plan paused for usage', () => {
    const discover = async (
      balance: number,
      others: Array<{ status: ContentPlanStatus }> = [],
    ) => {
      const periodEnd = new Date(Date.now() + 60_000).toISOString();
      const generatePlan = vi.fn();
      const service = new ContentProductionWorkflowService(
        {
          findForOrganization: vi.fn().mockResolvedValue([
            {
              agentConfig: optedIn,
              isActive: true,
              id: 'brand-1',
              userId: 'user-1',
            },
          ]),
        } as never,
        { generatePlan } as never,
        {} as never,
        {
          contentPlan: {
            findMany: vi.fn().mockResolvedValue([
              {
                brandId: 'brand-1',
                config: {
                  pausedRequiredCredits: 8,
                  periodEnd,
                  status: ContentPlanStatus.PAUSED,
                },
                id: 'paused-plan',
              },
              ...others.map((config, index) => ({
                brandId: 'brand-1',
                config: { ...config, periodEnd },
                id: `other-${index}`,
              })),
            ]),
          },
        } as never,
        {} as never,
        {} as never,
        { getOrganizationCreditsBalance: async () => balance } as never,
        {} as never,
      );
      const result = await service.discoverContentEngineBrands('org-1', {
        state: { acquired: true },
      });
      return { generatePlan, result, service };
    };

    it('leaves the brand alone while the wallet cannot cover the next item', async () => {
      const { result } = await discover(7);
      expect(result.items).toEqual([]);
    });

    it('resumes the same plan, without planning again, once it can', async () => {
      const { generatePlan, result, service } = await discover(8);
      expect(result.items).toEqual([
        expect.objectContaining({ id: 'brand-1', planId: 'paused-plan' }),
      ]);

      const definition = getActionDefinition(
        'content.production.engine.discover-brands',
      );
      if (!definition) throw new Error('missing discover-brands contract');
      expect(() =>
        compileActionContract(definition.id, {
          inputSchema: definition.inputSchema as Record<string, unknown>,
          outputSchema: definition.outputSchema as Record<string, unknown>,
        }).validateOutput(result, {
          executionId: 'execution-1',
          nodeId: 'discover',
        } as never),
      ).not.toThrow();

      const planned = await service.planContentEngineBrand('org-1', {
        item: (result.items as unknown[])[0],
      });
      expect(planned).toMatchObject({
        planId: 'paused-plan',
        status: 'planned',
      });
      expect(generatePlan).not.toHaveBeenCalled();
    });

    it('does not resume it next to another plan that is still open', async () => {
      const { result } = await discover(100, [
        { status: ContentPlanStatus.COMPLETED },
      ]);
      expect(result.items).toEqual([]);
    });
  });
});

describe('ContentProductionWorkflowService atomic actions', () => {
  function buildService() {
    const contentExecution = {
      executeSingleItem: vi.fn().mockResolvedValue({ status: 'COMPLETED' }),
      finalizePlanExecution: vi.fn().mockResolvedValue({
        results: [],
        summary: { completed: 0, failed: 0, paused: 0, total: 0 },
      }),
      preparePlanExecution: vi.fn().mockResolvedValue({
        baseInput: {},
        items: [],
        planId: 'plan-1',
      }),
    };
    const measurements = vi.fn().mockResolvedValue([]);
    const enhancement = {
      enhance: vi.fn(async (input: { prompt: string }) => ({
        enhancedPrompt: `Branded: ${input.prompt}`,
        status: 'applied',
      })),
    };
    const logger = { error: vi.fn(), log: vi.fn(), warn: vi.fn() };
    return {
      measurements,
      contentExecution,
      enhancement,
      logger,
      service: new ContentProductionWorkflowService(
        {} as never,
        {} as never,
        contentExecution as never,
        { contentPerformance: { findMany: measurements } } as never,
        {} as never,
        enhancement as never,
        {} as never,
        logger as never,
      ),
    };
  }

  it('selects a configured topic using only measured persona evidence', async () => {
    const { service, measurements } = buildService();
    measurements.mockResolvedValue([
      {
        postId: 'post-1',
        data: { promptUsed: 'Metrics that matter' },
        performanceScore: 80,
      },
    ]);
    const result = await service.prepareContentPipelinePersona({
      item: {
        id: 'persona-1',
        organizationId: 'org-1',
        brandId: 'brand-1',
        userId: 'user-1',
        label: 'Founder',
        credentialCount: 1,
        config: {
          profileImageUrl: 'https://example.com/profile.png',
          contentStrategy: {
            topics: ['shipping', 'metrics'],
            formats: [PersonaContentFormat.PHOTO],
          },
        },
      },
      now: '2026-09-24T00:00:00.000Z',
    });
    expect(measurements).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org-1',
          brandId: 'brand-1',
          post: expect.objectContaining({
            personaId: 'persona-1',
            organizationId: 'org-1',
            isDeleted: false,
          }),
        }),
      }),
    );
    expect(result.imageItems).toEqual([
      expect.objectContaining({
        prompt: expect.stringContaining(
          'metrics. Observed feedback: 1 prior posts',
        ),
      }),
    ]);
  });

  function photoPersona(overrides: Record<string, unknown> = {}) {
    return {
      brandId: 'brand-1',
      config: {
        contentStrategy: {
          formats: [PersonaContentFormat.PHOTO],
          tone: 'playful',
          topics: ['shipping'],
        },
        profileImageUrl: 'https://cdn.example.com/persona.png',
      },
      credentialCount: 1,
      id: 'persona-1',
      label: 'Founder',
      organizationId: 'org-1',
      userId: 'user-1',
      ...overrides,
    };
  }

  it('has the brand harness agent write the provider prompt from the persona brief', async () => {
    const { enhancement, service } = buildService();
    const result = await service.prepareContentPipelinePersona({
      item: photoPersona(),
      now: '2026-08-28T00:00:00.000Z',
    });

    expect(enhancement.enhance).toHaveBeenCalledWith({
      actorUserId: 'user-1',
      brandId: 'brand-1',
      contentType: 'image',
      harness: true,
      organizationId: 'org-1',
      prompt:
        'Persona: Founder. Tone: playful. Topic: shipping. No measured topic evidence yet.',
    });
    const [request] = result.imageItems as Array<Record<string, unknown>>;
    expect(request).toEqual(
      expect.objectContaining({
        prompt:
          'Branded: Persona: Founder. Tone: playful. Topic: shipping. No measured topic evidence yet.',
        step: expect.objectContaining({
          prompt:
            'Branded: Persona: Founder. Tone: playful. Topic: shipping. No measured topic evidence yet.',
        }),
      }),
    );
  });

  it('skips the persona instead of generating from an unbranded prompt', async () => {
    const { enhancement, service } = buildService();
    enhancement.enhance.mockRejectedValueOnce(new Error('provider down'));
    const failed = await service.prepareContentPipelinePersona({
      item: photoPersona(),
      now: '2026-08-28T00:00:00.000Z',
    });
    enhancement.enhance.mockResolvedValueOnce({
      enhancedPrompt: 'raw',
      status: 'skipped',
    });
    const unenhanced = await service.prepareContentPipelinePersona({
      item: photoPersona(),
      now: '2026-08-28T00:00:00.000Z',
    });

    for (const result of [failed, unenhanced]) {
      expect(result.status).toBe('skipped');
      expect(result.imageItems).toEqual([]);
    }
  });

  it('skips a persona with no brand to write from', async () => {
    const { enhancement, service } = buildService();
    const result = await service.prepareContentPipelinePersona({
      item: photoPersona({ brandId: undefined }),
      now: '2026-08-28T00:00:00.000Z',
    });

    expect(result.status).toBe('skipped');
    expect(enhancement.enhance).not.toHaveBeenCalled();
  });

  it.each([
    [PersonaContentFormat.PHOTO, 'imageItems'],
    [PersonaContentFormat.AUDIO, 'musicItems'],
    [PersonaContentFormat.VIDEO, 'videoItems'],
  ])(
    'routes %s through one typed child-workflow collection',
    async (format, key) => {
      const { service } = buildService();
      const result = await service.prepareContentPipelinePersona({
        item: {
          brandId: 'brand-1',
          config: {
            contentStrategy: { formats: [format], topics: ['shipping'] },
            profileImageUrl: 'https://cdn.example.com/persona.png',
          },
          credentials: [{ id: 'credential-1' }],
          id: 'persona-1',
          label: 'Founder',
          organizationId: 'org-1',
          userId: 'user-1',
        },
        now: '2026-08-28T00:00:00.000Z',
      });

      expect(result[key]).toHaveLength(1);
      expect(
        ['imageItems', 'musicItems', 'videoItems']
          .filter((candidate) => candidate !== key)
          .every(
            (candidate) =>
              Array.isArray(result[candidate]) &&
              (result[candidate] as unknown[]).length === 0,
          ),
      ).toBe(true);
    },
  );

  it.each([
    PersonaContentFormat.PHOTO,
    PersonaContentFormat.AUDIO,
    PersonaContentFormat.VIDEO,
  ])(
    'prepares a %s persona without platforms within the contract',
    async (format) => {
      const { service } = buildService();
      const prepared = await service.prepareContentPipelinePersona({
        item: photoPersona({
          config: {
            contentStrategy: { formats: [format], topics: ['shipping'] },
            profileImageUrl: 'https://cdn.example.com/persona.png',
          },
        }),
        now: '2026-08-28T00:00:00.000Z',
      });

      expect(prepared.status).toBe('prepared');
      expect(() =>
        actionContractFor(
          'content.production.autopilot.prepare-persona',
        ).validateOutput(prepared),
      ).not.toThrow();
    },
  );

  it('leaves the audio step model unset so it resolves the saved or registry music default', async () => {
    const { service } = buildService();
    const result = await service.prepareContentPipelinePersona({
      item: {
        brandId: 'brand-1',
        config: {
          contentStrategy: {
            formats: [PersonaContentFormat.AUDIO],
            topics: ['shipping'],
          },
          profileImageUrl: 'https://cdn.example.com/persona.png',
        },
        credentialCount: 1,
        id: 'persona-1',
        label: 'Founder',
        organizationId: 'org-1',
        userId: 'user-1',
      },
      now: '2026-08-28T00:00:00.000Z',
    });

    const [request] = result.musicItems as Array<{
      step: Record<string, unknown>;
    }>;
    expect(request?.step).toEqual({
      duration: 8,
      prompt: expect.any(String),
      type: 'text-to-music',
    });
  });

  it.each([
    [
      PersonaContentFormat.PHOTO,
      'imageItems',
      AUTOMATION_WORKFLOW_IDS.CONTENT_PIPELINE_IMAGE,
    ],
    [
      PersonaContentFormat.AUDIO,
      'musicItems',
      AUTOMATION_WORKFLOW_IDS.CONTENT_PIPELINE_MUSIC,
    ],
    [
      PersonaContentFormat.VIDEO,
      'videoItems',
      AUTOMATION_WORKFLOW_IDS.CONTENT_PIPELINE_VIDEO,
    ],
  ])(
    'delivers a prepared %s request every typed pipeline contract accepts',
    async (format, key, canonicalId) => {
      const { service } = buildService();
      const prepared = await service.prepareContentPipelinePersona({
        item: {
          brandId: 'brand-1',
          config: {
            contentStrategy: { formats: [format], topics: ['shipping'] },
            profileImageUrl: 'https://cdn.example.com/persona.png',
          },
          credentialCount: 1,
          id: 'persona-1',
          label: 'Founder',
          organizationId: 'org-1',
          userId: 'user-1',
        },
        now: '2026-08-28T00:00:00.000Z',
      });
      const [request] = prepared[key] as Record<string, unknown>[];
      const workflow = AUTOMATION_CHILD_WORKFLOWS.find(
        (definition) => definition.canonicalId === canonicalId,
      );
      const edgeValues: Record<string, unknown> = {
        pipelineContext: { hasCredentials: true },
        stepOutcome0: {
          ingredientId: 'ingredient-1',
          result: { contentType: 'image/png', url: 'https://cdn/x.png' },
          step: request?.step,
          stepIndex: 0,
          timingMs: 1,
        },
      };

      expect(request).toBeDefined();
      if (format === PersonaContentFormat.PHOTO)
        expect(request?.step).toMatchObject({
          model: 'flux-2-klein-4b',
        });
      expect(workflow?.definition.nodes).toHaveLength(3);
      for (const node of workflow?.definition.nodes ?? []) {
        const config = node.data.config as Record<string, unknown>;
        const actionId = String(config.actionId);
        const action = getActionDefinition(actionId);
        const contract = compileActionContract(actionId, {
          inputSchema: (action?.inputSchema ?? {}) as Readonly<
            Record<string, unknown>
          >,
          outputSchema: (action?.outputSchema ?? {}) as Readonly<
            Record<string, unknown>
          >,
        });
        // Mirrors the converter: the child's `request` input variable is
        // copied onto every node that lists it.
        const inputs = Object.fromEntries(
          (workflow?.definition.edges ?? [])
            .filter((edge) => edge.target === node.id)
            .map((edge) => [
              edge.targetHandle ?? edge.source,
              edgeValues[edge.targetHandle ?? edge.source],
            ]),
        );
        const provenance = {
          nodeId: node.id,
          runId: 'run',
          workflowId: canonicalId,
          workflowVersionId: 'v1',
        };

        expect(() =>
          contract.validateInput(
            buildActionExecutionInput({ ...config, request }, inputs),
            provenance,
          ),
        ).not.toThrow();
        expect(() =>
          contract.validateInput(
            buildActionExecutionInput(
              { ...config, request: { ...request, brandId: undefined } },
              inputs,
            ),
            provenance,
          ),
        ).toThrow(/brandId/);
      }
    },
  );

  it('adapts a planned brand into the plan execution atomic boundary', async () => {
    const { contentExecution, service } = buildService();
    await service.prepareContentEnginePlanExecution('org-1', {
      request: { brandId: 'brand-1', planId: 'plan-1', userId: 'user-1' },
    });

    expect(contentExecution.preparePlanExecution).toHaveBeenCalledWith(
      'org-1',
      'brand-1',
      'plan-1',
      'user-1',
    );
  });
});
