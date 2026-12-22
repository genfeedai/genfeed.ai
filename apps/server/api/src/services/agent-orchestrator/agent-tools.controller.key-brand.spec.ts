/**
 * Agent tool calls of a brand-limited API key (#9130): a call that names no
 * brand acts in the key's own, and the tools that read without one stay inside
 * the key's brands.
 */

import type { AuthenticatedUser as User } from '@api/auth/interfaces/authenticated-user.interface';
import type { UsersService } from '@api/collections/users/services/users.service';
import type { AgentScopeContextService } from '@api/index';
import type { AgentLocalTurnService } from '@api/services/agent-orchestrator/agent-local-turn.service';
import { AgentToolsController } from '@api/services/agent-orchestrator/agent-tools.controller';
import type { AgentUntrustedContentGateService } from '@api/services/agent-orchestrator/agent-untrusted-content-gate.service';
import type { ExecuteAgentToolDto } from '@api/services/agent-orchestrator/dto/execute-agent-tool.dto';
import { AgentPrepareToolHandler } from '@api/services/agent-orchestrator/tools/agent-prepare-tool-handler.service';
import { AgentProactiveToolHandler } from '@api/services/agent-orchestrator/tools/agent-proactive-tool-handler.service';
import type { AgentScheduleApprovalService } from '@api/services/agent-orchestrator/tools/agent-schedule-approval.service';
import type {
  AgentToolExecutorService,
  ToolExecutionContext,
} from '@api/services/agent-orchestrator/tools/agent-tool-executor.service';
import { AgentWorkflowToolExecuteService } from '@api/services/agent-orchestrator/tools/agent-workflow-tool-execute.service';
import { API_KEY_SCOPE_PRESETS } from '@genfeedai/contracts/constants';
import { testId } from '@helpers/testing/test-id.helper';
import { createMockLogger } from '@libs/logger/logger.mock';
import type { Request } from 'express';

const OWN_BRAND = testId('ownbrand');
const SECOND_BRAND = testId('secondbrand');
const SIBLING_BRAND = testId('siblingbrand');

function apiKey(overrides: Partial<User> = {}): User {
  return {
    brandId: OWN_BRAND,
    id: 'user-1',
    isApiKey: true,
    organizationId: 'org-1',
    scopes: [...API_KEY_SCOPE_PRESETS.mcp],
    userId: 'user-1',
    ...overrides,
  } as User;
}

interface Call {
  name: string;
  parameters: Record<string, unknown>;
}

function setup() {
  const calls: Call[] = [];
  const executor = {
    executeTool: async (name: string, parameters: Record<string, unknown>) => {
      calls.push({ name, parameters });
      return {
        creditsUsed: 0,
        data: { brands: [{ id: OWN_BRAND, label: 'Own' }] },
        success: true,
      };
    },
  };
  const controller = new AgentToolsController(
    executor as unknown as AgentToolExecutorService,
    {} as UsersService,
    createMockLogger(),
    {
      evaluateToolResult: async ({ content }: { content: string }) => ({
        content,
        outcome: 'allowed',
      }),
    } as unknown as AgentUntrustedContentGateService,
    {
      assertBrandAuthorized: async () => undefined,
    } as unknown as AgentScopeContextService,
    {} as AgentLocalTurnService,
    {} as AgentScheduleApprovalService,
  );
  const run = (name: string, user: User, body: ExecuteAgentToolDto = {}) =>
    controller.execute(name, body, user, {} as Request);
  const parametersOf = (name: string) =>
    calls.find((call) => call.name === name)?.parameters;

  return { parametersOf, run };
}

describe('agent tool calls of a brand-limited key', () => {
  it.each([
    ['its only brand', { allowedBrandIds: [OWN_BRAND] }, OWN_BRAND],
    [
      'its default of several',
      {
        allowedBrandIds: [OWN_BRAND, SECOND_BRAND],
        defaultBrandId: SECOND_BRAND,
      },
      SECOND_BRAND,
    ],
  ])('acts in %s when the call names none', async (_label, key, brandId) => {
    const { parametersOf, run } = setup();

    await run('get_posts', apiKey(key));

    expect(parametersOf('get_posts')).toEqual({ brandId });
  });

  it('asks for a brand when the key has several and no default', async () => {
    const { parametersOf, run } = setup();

    const result = await run(
      'get_posts',
      apiKey({ allowedBrandIds: [OWN_BRAND, SECOND_BRAND] }),
    );

    expect(result).toMatchObject({
      data: { recoveryAction: 'select_brand' },
      success: false,
    });
    expect(parametersOf('get_posts')).toBeUndefined();
  });

  it.each<[string, ExecuteAgentToolDto]>([
    ['in the parameters', { parameters: { brandId: SECOND_BRAND } }],
    ['in the context', { context: { brandId: SECOND_BRAND } }],
  ])('keeps a brand the call names %s', async (_label, body) => {
    const { parametersOf, run } = setup();

    await run(
      'get_posts',
      apiKey({
        allowedBrandIds: [OWN_BRAND, SECOND_BRAND],
        defaultBrandId: OWN_BRAND,
      }),
      body,
    );

    expect(parametersOf('get_posts')).toEqual(body.parameters ?? {});
  });

  it('lists the brands before one is picked', async () => {
    const { parametersOf, run } = setup();

    await run(
      'get_brands',
      apiKey({ allowedBrandIds: [OWN_BRAND, SECOND_BRAND] }),
    );

    expect(parametersOf('get_brands')).toEqual({});
  });

  it('leaves a key without a limit as it was', async () => {
    const { parametersOf, run } = setup();

    await run('get_posts', apiKey());

    expect(parametersOf('get_posts')).toEqual({});
  });
});

describe('agent tools that read without a brand argument', () => {
  const rows = [
    { brandId: OWN_BRAND, id: 'own', label: 'own' },
    { brandId: SIBLING_BRAND, id: 'sibling', label: 'sibling' },
    { brandId: null, id: 'shared', label: 'shared' },
  ];

  interface BrandWhere {
    AND?: Array<{ OR: Array<{ brandId: null | { in: string[] } }> }>;
  }

  /** Rows the brand part of `where` lets through. */
  function admitted(where: BrandWhere | undefined) {
    return rows.filter((row) =>
      (where?.AND ?? []).every((clause) =>
        clause.OR.some(({ brandId }) =>
          brandId === null
            ? row.brandId === null
            : brandId.in.includes(row.brandId ?? ''),
        ),
      ),
    );
  }

  const workflowsService = {
    findAll: async ({ where }: { where: BrandWhere }) => ({
      docs: admitted(where),
    }),
  };
  const context = (allowedBrandIds?: string[]) =>
    ({
      apiKeyContext: apiKey({ allowedBrandIds }),
      brandId: allowedBrandIds ? OWN_BRAND : undefined,
      organizationId: 'org-1',
      userId: 'user-1',
    }) as unknown as ToolExecutionContext;
  const restricted = context([OWN_BRAND, SECOND_BRAND]);
  const listed = (result: { data?: Record<string, unknown> }) =>
    ((result.data?.workflows ?? []) as Array<{ id: string }>).map(
      ({ id }) => id,
    );

  function workflowTools(executions: { findAll: unknown }) {
    return new AgentWorkflowToolExecuteService(
      workflowsService as never,
      {} as never,
      {} as never,
      executions as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
  }

  it('lists the workflows of the acting brand and of no brand', async () => {
    const result = await workflowTools({ findAll: vi.fn() }).listWorkflows(
      {},
      restricted,
    );

    expect(listed(result)).toEqual(['own', 'shared']);
  });

  it('lists every workflow for a caller without a brand limit', async () => {
    const result = await workflowTools({ findAll: vi.fn() }).listWorkflows(
      {},
      context(),
    );

    expect(listed(result)).toEqual(['own', 'sibling', 'shared']);
  });

  it('lists the runs of the workflows the key may see', async () => {
    let runWhere: { workflow?: BrandWhere } = {};
    const tools = workflowTools({
      findAll: async (query: { where: { workflow?: BrandWhere } }) => {
        runWhere = query.where;
        return { docs: [] };
      },
    });

    await tools.listWorkflowRuns({}, restricted);

    expect(admitted(runWhere.workflow).map(({ id }) => id)).toEqual([
      'own',
      'shared',
    ]);
  });

  it('offers the workflows of the acting brand on a trigger card', async () => {
    const handler = Object.assign(
      Object.create(AgentPrepareToolHandler.prototype),
      { workflowsService },
    ) as AgentPrepareToolHandler;

    const result = await handler.prepareWorkflowTrigger({}, restricted);

    const card = result.nextActions?.[0] as
      | { workflows?: Array<{ id: string }> }
      | undefined;
    expect(card?.workflows?.map(({ id }) => id)).toEqual(['own', 'shared']);
  });

  it('counts approvals of the acting brand only', async () => {
    const pendingByBrand: Record<string, number> = {
      [OWN_BRAND]: 2,
      [SIBLING_BRAND]: 5,
    };
    const handler = Object.assign(
      Object.create(AgentProactiveToolHandler.prototype),
      {
        turboRunService: {
          getTurboRuns: async (
            _organizationId: string,
            query: { brandIds?: string[] },
          ) => {
            const items = (query.brandIds ?? Object.keys(pendingByBrand)).map(
              (brandId) => ({ pendingCount: pendingByBrand[brandId] ?? 0 }),
            );
            return { items, total: items.length };
          },
        },
      },
    ) as AgentProactiveToolHandler;

    const result = await handler.getApprovalSummary(restricted);

    expect(result.data?.totalPending).toBe(2);
  });
});
