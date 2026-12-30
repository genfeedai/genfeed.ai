import {
  MCP_CATALOG_TOOL_NAMES,
  MEDIA_GENERATION_CREDIT_FLOORS,
} from '@genfeedai/actions';
import { asConfigService } from '@libs/config/config.mock';
import { type MockLogger } from '@libs/logger/logger.mock';
import { LoggerService } from '@libs/logger/logger.service';
import { McpAuthGuard } from '@mcp/guards/mcp-auth.guard';
import {
  MCP_RESOURCES,
  McpResourceUri,
  PUBLIC_MCP_RESOURCES,
} from '@mcp/mcp/resource-catalog';
import { getPublicAppUrl } from '@mcp/mcp/setup-page';
import { ClientService } from '@mcp/services/client.service';
import { withMergedToolCalls } from '@mcp/services/tool-registry.endpoints.testing';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import { Test, TestingModule } from '@nestjs/testing';

const MOCK_TOOLS = [
  {
    creditPricing: {
      maximum: MEDIA_GENERATION_CREDIT_FLOORS.video,
      minimum: MEDIA_GENERATION_CREDIT_FLOORS.music,
      mode: 'variable' as const,
      unit: 'generation',
    },
    mutationPolicy: 'direct' as const,
    name: 'generate',
    requiredRole: undefined,
    surfaces: { mcp: true },
  },
  {
    name: 'get_articles',
    requiredRole: undefined,
    surfaces: { mcp: true },
  },
  ...[
    'enhance_prompt',
    'generate_content',
    'generate_turbo_content',
    'transform_media',
  ].map((name) => ({
    name,
    requiredRole: undefined,
    surfaces: { mcp: true },
  })),
  { name: 'find_tools', requiredRole: undefined, surfaces: { mcp: true } },
  { name: 'get_account', requiredRole: undefined, surfaces: { mcp: true } },
  { name: 'get_trends', requiredRole: undefined, surfaces: { mcp: true } },
  {
    mutationPolicy: 'approval-required',
    name: 'create_post',
    requiredRole: undefined,
    surfaces: { mcp: true },
  },
  {
    name: 'request_media_upload',
    requiredRole: undefined,
    surfaces: { mcp: true },
  },
  { name: 'get_posts', requiredRole: undefined, surfaces: { mcp: true } },
  {
    mutationPolicy: 'approval-required',
    name: 'create_article_draft',
    requiredRole: undefined,
    surfaces: { mcp: true },
  },
  { name: 'create_workflow', requiredRole: undefined, surfaces: { mcp: true } },
  {
    name: 'execute_workflow',
    requiredRole: undefined,
    surfaces: { mcp: true },
  },
  { name: 'get_workflows', requiredRole: undefined, surfaces: { mcp: true } },
  {
    name: 'inspect_workflow',
    requiredRole: undefined,
    surfaces: { mcp: true },
  },
  {
    name: 'duplicate_workflow',
    requiredRole: undefined,
    surfaces: { mcp: true },
  },
  {
    name: 'set_workflow_schedule',
    requiredRole: undefined,
    surfaces: { mcp: true },
  },
  {
    name: 'get_workflow_runs',
    requiredRole: undefined,
    surfaces: { mcp: true },
  },
  {
    name: 'get_workflow_run',
    requiredRole: undefined,
    surfaces: { mcp: true },
  },
  // Mocked as admin-gated for the role-gate test below (its production tier is
  // user). It stands in for a role-gated tool that still dispatches to a live
  // executor — the fleet admin tools it previously stood in for were dropped
  // from the OSS MCP surface in PR 5/6.
  {
    name: 'get_workflow_status',
    requiredRole: 'admin',
    surfaces: { mcp: true },
  },
  {
    name: 'get_video_analytics',
    requiredRole: undefined,
    surfaces: { mcp: true },
  },
  {
    name: 'get_content_analytics',
    requiredRole: undefined,
    surfaces: { mcp: true },
  },
  {
    name: 'get_google_ads_keyword_performance',
    // Matches production (source.ts) — this tool is user-tier, not admin.
    requiredRole: 'user',
    surfaces: { mcp: true },
  },
  {
    name: 'get_social_conversations',
    requiredRole: 'user',
    surfaces: { mcp: true },
  },
  {
    name: 'get_social_conversation',
    requiredRole: 'user',
    surfaces: { mcp: true },
  },
  {
    name: 'create_social_reply_draft',
    requiredRole: 'user',
    surfaces: { mcp: true },
  },
  {
    mutationPolicy: 'approval-required',
    name: 'approve_social_draft',
    requiredRole: 'user',
    surfaces: { mcp: true },
  },
  {
    name: 'reject_social_draft',
    requiredRole: 'user',
    surfaces: { mcp: true },
  },
  {
    mutationPolicy: 'approval-required',
    name: 'post_social_reply',
    requiredRole: 'user',
    surfaces: { mcp: true },
  },
  {
    mutationPolicy: 'approval-required',
    name: 'send_social_dm',
    requiredRole: 'user',
    surfaces: { mcp: true },
  },
  {
    name: 'tag_social_conversation',
    requiredRole: 'user',
    surfaces: { mcp: true },
  },
  {
    name: 'assign_social_conversation',
    requiredRole: 'user',
    surfaces: { mcp: true },
  },
  {
    name: 'mark_social_conversation_resolved',
    requiredRole: 'user',
    surfaces: { mcp: true },
  },
  {
    name: 'onboard_brand',
    requiredRole: 'user',
    surfaces: { mcp: true },
  },
];

// The tools a merged tool runs and the merged tools themselves, the way the
// registry resolves a call: the merged name first, then the tool it runs.
const TOOLS_BY_NAME = new Map(
  [
    ...MOCK_TOOLS,
    ...MCP_CATALOG_TOOL_NAMES.map((name) => ({
      name,
      requiredRole: undefined,
      surfaces: { mcp: true },
    })),
  ].map((tool) => [
    tool.name,
    { parameters: { properties: {}, required: [], type: 'object' }, ...tool },
  ]),
);

vi.mock('@genfeedai/actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/actions')>();
  return {
    ...actual,
    getToolByName: vi.fn((name: string) => TOOLS_BY_NAME.get(name)),
    getToolsForSurface: vi.fn(
      (surface: Parameters<typeof actual.getToolsForSurface>[0]) =>
        surface === 'mcp' ? MOCK_TOOLS : actual.getToolsForSurface(surface),
    ),
    toMcpTools: vi.fn((tools) => tools),
  };
});

vi.mock('@mcp/guards/mcp-auth.guard', () => ({
  McpAuthGuard: {
    checkToolRole: vi.fn(),
  },
}));

describe('ToolRegistryService', () => {
  let service: ToolRegistryService;
  let clientService: {
    executeAgentTool: ReturnType<typeof vi.fn>;
    listVideoPerformance: ReturnType<typeof vi.fn>;
    searchArticles: ReturnType<typeof vi.fn>;
    createArticleDraft: ReturnType<typeof vi.fn>;
    createApproval: ReturnType<typeof vi.fn>;
    isApprovalRequired: ReturnType<typeof vi.fn>;
    approveSocialDraft: ReturnType<typeof vi.fn>;
    assignSocialConversation: ReturnType<typeof vi.fn>;
    createSocialReplyDraft: ReturnType<typeof vi.fn>;
    getWorkflowStatus: ReturnType<typeof vi.fn>;
    getSocialConversation: ReturnType<typeof vi.fn>;
    inspectWorkflow: ReturnType<typeof vi.fn>;
    inspectWorkflowTemplate: ReturnType<typeof vi.fn>;
    duplicateWorkflow: ReturnType<typeof vi.fn>;
    setWorkflowSchedule: ReturnType<typeof vi.fn>;
    readPublishApproval: ReturnType<typeof vi.fn>;
    listWorkflowRuns: ReturnType<typeof vi.fn>;
    getWorkflowRun: ReturnType<typeof vi.fn>;
    listSocialConversations: ReturnType<typeof vi.fn>;
    markSocialConversationResolved: ReturnType<typeof vi.fn>;
    postSocialReply: ReturnType<typeof vi.fn>;
    rejectSocialDraft: ReturnType<typeof vi.fn>;
    sendSocialDm: ReturnType<typeof vi.fn>;
    canSwitchOrganizations: ReturnType<typeof vi.fn>;
    listOrganizations: ReturnType<typeof vi.fn>;
    runInOrganization: ReturnType<typeof vi.fn>;
    switchOrganization: ReturnType<typeof vi.fn>;
    setBearerToken: ReturnType<typeof vi.fn>;
    updateSocialTags: ReturnType<typeof vi.fn>;
  };
  let logger: MockLogger;

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ToolRegistryService,
        {
          provide: ClientService,
          useValue: {
            searchArticles: vi.fn(),
            approveSocialDraft: vi
              .fn()
              .mockResolvedValue({ id: 'msg-approved', status: 'sent' }),
            assignSocialConversation: vi
              .fn()
              .mockResolvedValue({ assignedOwnerId: 'user-2', id: 'conv-1' }),
            isApprovalRequired: vi.fn().mockResolvedValue(true),
            createApproval: vi.fn().mockImplementation((toolName: string) =>
              Promise.resolve({
                id: 'apr-1',
                status: 'PENDING',
                toolName,
              }),
            ),
            createArticleDraft: vi.fn().mockResolvedValue({
              id: 'art-1',
              status: 'draft',
              title: 'AI News',
              wordCount: 500,
            }),
            createSocialReplyDraft: vi
              .fn()
              .mockResolvedValue({ id: 'msg-draft', status: 'draft' }),
            executeAgentTool: vi.fn().mockImplementation((name: string) =>
              Promise.resolve({
                creditsUsed: 1,
                data: { name, result: 'ok' },
                success: true,
              }),
            ),
            getSocialConversation: vi.fn().mockResolvedValue({
              conversation: { id: 'conv-1', status: 'open' },
              messages: [{ id: 'msg-1', status: 'received' }],
            }),
            listVideoPerformance: vi
              .fn()
              .mockResolvedValue([{ id: 'cp-1', views: 1000 }]),
            getWorkflowStatus: vi.fn().mockResolvedValue({
              currentStepIndex: 0,
              id: 'wf-1',
              name: 'My Flow',
              status: 'active',
              steps: [],
            }),
            inspectWorkflowTemplate: vi.fn().mockResolvedValue(undefined),
            inspectWorkflow: vi.fn().mockResolvedValue({
              id: 'wf-1',
              name: 'System Flow',
              nodeCount: 2,
              status: 'draft',
            }),
            duplicateWorkflow: vi.fn().mockResolvedValue({
              id: 'wf-copy-1',
              name: 'System Flow (Copy)',
              status: 'draft',
            }),
            readPublishApproval: vi
              .fn()
              .mockResolvedValue({ requiresApproval: false }),
            setWorkflowSchedule: vi.fn().mockResolvedValue({
              enabled: true,
              id: 'wf-copy-1',
              schedule: '0 9 * * *',
              timezone: 'UTC',
            }),
            listWorkflowRuns: vi
              .fn()
              .mockResolvedValue([{ id: 'run-1', status: 'completed' }]),
            getWorkflowRun: vi.fn().mockResolvedValue({
              id: 'run-1',
              progress: 100,
              status: 'completed',
            }),
            listSocialConversations: vi.fn().mockResolvedValue({
              conversations: [{ id: 'conv-1', status: 'open' }],
              meta: { page: 1 },
            }),
            markSocialConversationResolved: vi
              .fn()
              .mockResolvedValue({ id: 'conv-1', status: 'resolved' }),
            postSocialReply: vi
              .fn()
              .mockResolvedValue({ id: 'msg-reply', status: 'sent' }),
            rejectSocialDraft: vi
              .fn()
              .mockResolvedValue({ id: 'msg-draft', status: 'rejected' }),
            sendSocialDm: vi
              .fn()
              .mockResolvedValue({ id: 'msg-dm', status: 'sent' }),
            canSwitchOrganizations: vi.fn().mockResolvedValue(true),
            listOrganizations: vi.fn().mockResolvedValue([
              { id: 'org-a', isActive: true, label: 'Acme', slug: 'acme' },
              { id: 'org-b', isActive: false, label: 'Beta', slug: 'beta' },
            ]),
            runInOrganization: vi.fn(
              (_organizationId: string, work: () => Promise<unknown>) => work(),
            ),
            switchOrganization: vi.fn(),
            setBearerToken: vi.fn(),
            updateSocialTags: vi
              .fn()
              .mockResolvedValue({ id: 'conv-1', tags: ['lead'] }),
          },
        },
        {
          provide: LoggerService,
          useValue: {
            debug: vi.fn(),
            error: vi.fn(),
            log: vi.fn(),
            warn: vi.fn(),
          },
        },
      ],
    }).compile();

    service = withMergedToolCalls(module.get(ToolRegistryService));
    clientService = module.get(ClientService);
    logger = module.get(LoggerService);
  });

  it('getTools returns the MCP tool list', () => {
    const tools = service.getTools();
    expect(Array.isArray(tools)).toBe(true);
    expect(tools.length).toBeGreaterThan(0);
  });

  it('getResources returns the shared catalog', () => {
    const resources = service.getResources();
    expect(resources).toEqual([...MCP_RESOURCES]);
    expect(resources.map((resource) => resource.uri)).toContain(
      McpResourceUri.AGENT_GUIDE,
    );
    expect(resources.map((resource) => resource.uri)).toContain(
      McpResourceUri.VIDEO_ANALYTICS,
    );
    expect(resources.map((resource) => resource.uri)).toContain(
      McpResourceUri.ORGANIZATION_ANALYTICS,
    );
  });

  it('getPublicResources returns only safe discovery content', () => {
    expect(service.getPublicResources()).toEqual([...PUBLIC_MCP_RESOURCES]);
  });

  it('getResources hands out a copy, never the shared array', () => {
    service.getResources().pop();

    expect(service.getResources()).toHaveLength(MCP_RESOURCES.length);
  });

  it('handleToolCall generate returns a pending approval and does not run', async () => {
    const result = await service.handleToolCall({
      arguments: { brandId: 'brand-1', prompt: 'AI surfing', type: 'video' },
      name: 'generate',
    });

    expect(clientService.executeAgentTool).not.toHaveBeenCalled();
    expect(clientService.createApproval).toHaveBeenCalledWith('generate', {
      brandId: 'brand-1',
      prompt: 'AI surfing',
      type: 'video',
    });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        code: 'approval_pending',
      },
    });
    expect(result).not.toHaveProperty('structuredContent.estimatedCredits');
    expect(JSON.stringify(result)).toContain(
      'A model-specific credit quote is unavailable',
    );
  });

  it('shows both the frozen avatar total and the rendered-duration rate', async () => {
    const pricingSummary =
      'About 30 seconds at roughly 13 credits per second of avatar video. Final cost depends on rendered duration.';
    clientService.createApproval.mockResolvedValueOnce({
      generationQuote: {
        credits: 392,
        isAvailable: true,
        modelKey: 'heygen/avatar',
        pricingSummary,
      },
      id: 'apr-1',
      status: 'PENDING',
      toolName: 'generate',
    });
    const result = await service.handleToolCall({
      arguments: { brandId: 'brand-1', prompt: 'Launch week', type: 'avatar' },
      name: 'generate',
    });
    expect(result).toMatchObject({
      structuredContent: { estimatedCredits: 392, pricingSummary },
    });
    expect(JSON.stringify(result.content)).toContain(
      `Estimated cost: 392 credits. ${pricingSummary}`,
    );
  });

  it('handleToolCall generate avatar queues for approval and names the per-second price', async () => {
    const result = await service.handleToolCall({
      arguments: { brandId: 'brand-1', prompt: 'Launch week', type: 'avatar' },
      name: 'generate',
    });

    expect(clientService.executeAgentTool).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { code: 'approval_pending' },
    });
    expect(JSON.stringify(result)).toContain('per second of avatar video');
    expect(JSON.stringify(result)).not.toContain('model-specific credit quote');
  });

  describe('organization named on a call', () => {
    // The connection's right to switch comes from the request's identity check,
    // not from a second lookup, so a call that names an organization arrives on
    // a connection built as switchable.
    function connectAsSwitchable() {
      service = withMergedToolCalls(
        new ToolRegistryService(
          clientService as unknown as ClientService,
          logger,
          'user',
          undefined,
          'standard',
          true,
        ),
      );
    }

    // Records the organization a tool call ran in, and the arguments it got.
    function recordToolCalls() {
      let activeOrganization: string | null = null;
      const calls: { args: unknown; organization: string | null }[] = [];
      clientService.runInOrganization.mockImplementation(
        async (organizationId: string, work: () => Promise<unknown>) => {
          activeOrganization = organizationId;
          try {
            return await work();
          } finally {
            activeOrganization = null;
          }
        },
      );
      clientService.executeAgentTool.mockImplementation(
        async (_name: string, args: unknown) => {
          calls.push({ args, organization: activeOrganization });
          return { creditsUsed: 0, data: { ok: true }, success: true };
        },
      );
      return calls;
    }

    it('runs the call inside the named organization and keeps the argument out of the tool', async () => {
      connectAsSwitchable();
      const calls = recordToolCalls();

      await service.handleToolCall({
        arguments: { organization: 'beta', topic: 'launch' },
        name: 'get_account',
      });

      expect(calls).toEqual([
        {
          args: { includeLogo: true, topic: 'launch' },
          organization: 'org-b',
        },
      ]);
    });

    it('refuses a connection limited to one organization instead of answering from the wrong one', async () => {
      const calls = recordToolCalls();
      service = withMergedToolCalls(
        new ToolRegistryService(
          clientService as unknown as ClientService,
          logger,
          'user',
          undefined,
          'standard',
          false,
        ),
      );

      const result = await service.handleToolCall({
        arguments: { organization: 'beta' },
        name: 'get_account',
      });

      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          code: 'unauthorized',
          message: expect.stringContaining(
            'Reconnect and choose "All organizations"',
          ),
        },
      });
      expect(calls).toEqual([]);
      expect(clientService.listOrganizations).not.toHaveBeenCalled();
    });

    it('refuses an organization the user does not have', async () => {
      connectAsSwitchable();
      const calls = recordToolCalls();

      const result = await service.handleToolCall({
        arguments: { organization: 'Nowhere' },
        name: 'get_account',
      });

      expect(result).toMatchObject({ isError: true });
      expect(JSON.stringify(result)).toContain('No organization matches');
      expect(calls).toEqual([]);
    });

    it('returns the organization lookup retry delay without running the tool', async () => {
      connectAsSwitchable();
      const calls = recordToolCalls();
      clientService.listOrganizations.mockRejectedValueOnce(
        new McpUpstreamError('Organization lookup rate limit reached.', {
          retryAfterSeconds: 12,
          status: 429,
        }),
      );

      await expect(
        service.handleToolCall({
          arguments: { organization: 'beta' },
          name: 'get_account',
        }),
      ).resolves.toMatchObject({
        isError: true,
        structuredContent: { code: 'rate_limited', retryAfterSeconds: 12 },
      });
      expect(calls).toEqual([]);
    });

    it('tells an all-organizations connection which organization it started in and which others it can name', async () => {
      clientService.executeAgentTool.mockResolvedValue({
        creditsUsed: 0,
        data: { profile: { organizationName: 'Acme', role: 'owner' } },
        success: true,
      });

      const result = await service.handleToolCall({
        arguments: {},
        name: 'get_account',
      });

      expect(JSON.stringify(result)).toContain('Organization: Acme');
      expect(JSON.stringify(result)).toContain(
        'Organizations: Acme (default), Beta.',
      );
    });

    it('does not list other organizations on a connection limited to one', async () => {
      clientService.canSwitchOrganizations.mockResolvedValue(false);
      clientService.executeAgentTool.mockResolvedValue({
        creditsUsed: 0,
        data: { profile: { organizationName: 'Acme', role: 'owner' } },
        success: true,
      });

      const result = await service.handleToolCall({
        arguments: {},
        name: 'get_account',
      });

      expect(JSON.stringify(result)).not.toContain('Organizations:');
    });

    it('acts in the active organization when none is named', async () => {
      const calls = recordToolCalls();

      await service.handleToolCall({ arguments: {}, name: 'get_account' });

      expect(calls).toEqual([
        { args: { includeLogo: true }, organization: null },
      ]);
    });
  });

  describe('brand names beside brand ids (#7138)', () => {
    it('adds the brand name to a result that carries a brandId', async () => {
      clientService.executeAgentTool
        .mockResolvedValueOnce({
          creditsUsed: 0,
          data: { brandId: 'brand-1', trends: [] },
          success: true,
        })
        .mockResolvedValueOnce({
          creditsUsed: 0,
          data: { brands: [{ id: 'brand-1', label: 'Acme', name: 'acme' }] },
          success: true,
        });

      const result = await service.handleToolCall({
        arguments: {},
        name: 'get_trends',
      });

      expect(clientService.executeAgentTool).toHaveBeenLastCalledWith(
        'get_brands',
        {},
      );
      expect(result).toMatchObject({
        structuredContent: {
          data: { brandId: 'brand-1', brandName: 'Acme' },
        },
      });
    });

    it('does not look up brands for a result without a brandId', async () => {
      clientService.executeAgentTool.mockResolvedValueOnce({
        creditsUsed: 0,
        data: { trends: [] },
        success: true,
      });

      await service.handleToolCall({ arguments: {}, name: 'get_trends' });

      expect(clientService.executeAgentTool).toHaveBeenCalledTimes(1);
    });

    it('returns the result unchanged when the brand lookup fails', async () => {
      clientService.executeAgentTool
        .mockResolvedValueOnce({
          creditsUsed: 0,
          data: { brandId: 'brand-1' },
          success: true,
        })
        .mockRejectedValueOnce(new Error('down'));

      const result = await service.handleToolCall({
        arguments: {},
        name: 'get_trends',
      });

      expect(result).toMatchObject({
        structuredContent: { data: { brandId: 'brand-1' } },
      });
      expect(JSON.stringify(result)).not.toContain('brandName');
    });
  });

  describe('generation brand requirement (#5786)', () => {
    const brandListing = {
      creditsUsed: 0,
      data: {
        brands: [
          { id: 'brand-1', label: 'Acme', name: 'acme' },
          { id: 'brand-2', label: '', name: 'Beta' },
        ],
      },
      success: true,
    };

    it.each([
      'generate',
      'generate_content',
      'generate_turbo_content',
      'enhance_prompt',
      'transform_media',
    ])(
      '%s without brandId lists the caller brands and neither queues nor runs',
      async (name) => {
        clientService.executeAgentTool.mockResolvedValueOnce(brandListing);

        const result = await service.handleToolCall({
          arguments: { prompt: 'AI surfing' },
          name,
        });

        expect(clientService.executeAgentTool).toHaveBeenCalledTimes(1);
        expect(clientService.executeAgentTool).toHaveBeenCalledWith(
          'get_brands',
          {},
        );
        expect(clientService.createApproval).not.toHaveBeenCalled();
        expect(result).toMatchObject({
          isError: true,
          structuredContent: {
            brands: [
              { id: 'brand-1', label: 'Acme' },
              { id: 'brand-2', label: 'Beta' },
            ],
            code: 'brand_required',
          },
        });
        expect(JSON.stringify(result)).toContain(
          'Available brands: Acme, Beta',
        );
      },
    );

    it('treats a blank brandId as missing', async () => {
      clientService.executeAgentTool.mockResolvedValueOnce(brandListing);

      const result = await service.handleToolCall({
        arguments: { brandId: '   ', prompt: 'x', type: 'image' },
        name: 'generate',
      });

      expect(clientService.createApproval).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        structuredContent: { code: 'brand_required' },
      });
    });

    it('still rejects with an empty list when the brand listing fails', async () => {
      clientService.executeAgentTool.mockResolvedValueOnce({
        creditsUsed: 0,
        error: 'unavailable',
        success: false,
      });

      const result = await service.handleToolCall({
        arguments: { prompt: 'x' },
        name: 'generate_content',
      });

      expect(result).toMatchObject({
        isError: true,
        structuredContent: { brands: [], code: 'brand_required' },
      });
      expect(JSON.stringify(result)).toContain('could not be loaded');
      expect(JSON.stringify(result)).not.toContain('no brand');
    });

    it('sends a zero-brand caller to the app and an admin instead of a dead end (#7176)', async () => {
      clientService.executeAgentTool.mockResolvedValueOnce({
        creditsUsed: 0,
        data: { brands: [] },
        success: true,
      });

      const result = await service.handleToolCall({
        arguments: { prompt: 'x' },
        name: 'generate_content',
      });

      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          brands: [],
          code: 'brand_required',
          nextStepUrl: expect.stringContaining(
            '/agent?settings=organization%2Fbrands',
          ),
        },
      });
      expect(JSON.stringify(result)).toContain('Create a brand in Genfeed');
      expect(JSON.stringify(result)).toContain('organization admin');
      expect(JSON.stringify(result)).toContain('Continue in Genfeed');
    });

    it('asks create_post for a brand only when the organization has several (#10071)', async () => {
      clientService.executeAgentTool.mockResolvedValueOnce(brandListing);

      const result = await service.handleToolCall({
        arguments: { content: 'Draft copy' },
        name: 'create_post',
      });

      expect(clientService.createApproval).not.toHaveBeenCalled();
      expect(result).toMatchObject({
        isError: true,
        structuredContent: {
          brands: [
            { id: 'brand-1', label: 'Acme' },
            { id: 'brand-2', label: 'Beta' },
          ],
          code: 'brand_required',
        },
      });
      const text = JSON.stringify(result.content);
      expect(text).toContain('Choose a brand for this call');
      expect(text).toContain('Available brands: Acme, Beta');
      expect(text).not.toMatch(/brand-1|brand-2|brandId/);
    });

    it('lets a create_post that names its brand through without listing brands', async () => {
      clientService.createApproval.mockResolvedValueOnce({
        id: 'apr-1',
        status: 'PENDING',
        toolName: 'create_post',
      });

      await service.handleToolCall({
        arguments: { brandId: 'brand-2', content: 'Draft copy' },
        name: 'create_post',
      });

      expect(clientService.executeAgentTool).not.toHaveBeenCalledWith(
        'get_brands',
        {},
      );
    });

    it('does not block create_post for a single-brand organization', async () => {
      clientService.executeAgentTool.mockResolvedValueOnce({
        creditsUsed: 0,
        data: { brands: [{ id: 'brand-1', label: 'Acme' }] },
        success: true,
      });
      clientService.createApproval.mockResolvedValueOnce({
        id: 'apr-1',
        status: 'PENDING',
        toolName: 'create_post',
      });

      const result = await service.handleToolCall({
        arguments: { content: 'Draft copy' },
        name: 'create_post',
      });

      expect(JSON.stringify(result)).not.toContain('brand_required');
    });

    it('asks request_media_upload for a brand when the organization has several, so an upload never lands in the wrong brand (#11076)', async () => {
      clientService.executeAgentTool.mockResolvedValueOnce(brandListing);

      const result = await service.handleToolCall({
        arguments: { contentType: 'image/png', filename: 'photo.png' },
        name: 'request_media_upload',
      });

      expect(clientService.executeAgentTool).toHaveBeenCalledTimes(1);
      expect(clientService.executeAgentTool).toHaveBeenCalledWith(
        'get_brands',
        {},
      );
      expect(result).toMatchObject({
        isError: true,
        structuredContent: { code: 'brand_required' },
      });
    });

    it('binds the single brand into the create_post arguments before dispatch or approval (#10071)', async () => {
      clientService.executeAgentTool.mockResolvedValueOnce({
        creditsUsed: 0,
        data: { brands: [{ id: 'brand-1', label: 'Acme' }] },
        success: true,
      });

      await service.handleToolCall({
        arguments: { content: 'Draft copy' },
        name: 'create_post',
      });

      expect(clientService.executeAgentTool).toHaveBeenLastCalledWith(
        'create_post',
        { brandId: 'brand-1', content: 'Draft copy' },
        undefined,
      );
    });

    it('does not ask for a brand on tools outside the generation set', async () => {
      await service.handleToolCall({ arguments: {}, name: 'get_trends' });

      expect(clientService.executeAgentTool).toHaveBeenCalledWith(
        'get_trends',
        {},
        undefined,
      );
    });
  });

  it('handleToolCall generate presents the model quote as the approval estimate', async () => {
    clientService.createApproval.mockResolvedValueOnce({
      generationQuote: {
        credits: 321,
        isAvailable: true,
        modelKey: 'selected-video-model',
      },
      id: 'apr-1',
      status: 'PENDING',
      toolName: 'generate',
    });

    const result = await service.handleToolCall({
      arguments: { brandId: 'brand-1', prompt: 'AI surfing', type: 'video' },
      name: 'generate',
    });

    expect(clientService.executeAgentTool).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        code: 'approval_pending',
        estimatedCredits: 321,
      },
    });
  });

  it('handleToolCall generate never presents an unavailable quote as the estimate', async () => {
    clientService.createApproval.mockResolvedValueOnce({
      generationQuote: {
        credits: 321,
        isAvailable: false,
        modelKey: 'selected-video-model',
      },
      id: 'apr-1',
      status: 'PENDING',
      toolName: 'generate',
    });

    const result = await service.handleToolCall({
      arguments: { brandId: 'brand-1', prompt: 'AI surfing', type: 'video' },
      name: 'generate',
    });

    expect(result).not.toHaveProperty('structuredContent.estimatedCredits');
    expect(JSON.stringify(result)).toContain(
      'A model-specific credit quote is unavailable',
    );
  });

  it('handleToolCall onboard_brand runs the agent tool for its action (#6268)', async () => {
    await service.handleToolCall({
      arguments: {
        action: 'scan_url',
        brandId: 'brand-1',
        goals: ['ignored for a scan'],
        url: 'https://acme.example',
      },
      name: 'onboard_brand',
    });
    expect(clientService.executeAgentTool).toHaveBeenLastCalledWith(
      'scan_brand_url',
      { brandId: 'brand-1', url: 'https://acme.example' },
      undefined,
      75_000,
    );

    await service.handleToolCall({
      arguments: { action: 'complete', brandId: 'brand-1' },
      name: 'onboard_brand',
    });
    expect(clientService.executeAgentTool).toHaveBeenLastCalledWith(
      'complete_onboarding',
      {},
      undefined,
      undefined,
    );
  });

  describe('the logo on the website scan card', () => {
    const scan = {
      brandId: 'brand-1',
      sourceUrl: 'https://acme.example',
      status: 'scanned',
      summary: { logoUrl: 'https://acme.example/logo.png', name: 'Acme' },
    };
    const logo = {
      cdnUrl: 'https://cdn.genfeed.ai/logos/acme?sig=1',
      id: 'a1',
    };
    const scanWith = async (readBrand: () => Promise<unknown>) => {
      clientService.executeAgentTool.mockImplementation((name: string) =>
        name === 'get_brands'
          ? readBrand()
          : Promise.resolve({ creditsUsed: 0, data: scan, success: true }),
      );
      const result: unknown = await service.handleToolCall({
        arguments: { action: 'scan_url', url: 'https://acme.example' },
        name: 'onboard_brand',
      });
      return result as {
        structuredContent: {
          data: unknown;
          genfeedCards: { cards: { avatarUrl?: string; title: string }[] };
        };
      };
    };

    it('is the copy saved to the brand, kept out of the data the model reads', async () => {
      const { structuredContent } = await scanWith(async () => ({
        creditsUsed: 0,
        data: { brand: { id: 'brand-1', logo } },
        success: true,
      }));

      expect(structuredContent.genfeedCards.cards[0].avatarUrl).toBe(
        logo.cdnUrl,
      );
      expect(structuredContent.data).toEqual(scan);
    });

    it('stays a letter tile when the brand cannot be read', async () => {
      const { structuredContent } = await scanWith(() =>
        Promise.reject(new Error('down')),
      );

      expect(structuredContent.genfeedCards.cards[0]).toMatchObject({
        title: 'Acme',
      });
      expect(structuredContent.genfeedCards.cards[0].avatarUrl).toBeUndefined();
    });
  });

  it('handleToolCall onboard_brand rejects an unknown action without calling the API', async () => {
    const result = await service.handleToolCall({
      arguments: { action: 'skip' },
      name: 'onboard_brand',
    });

    expect(result).toMatchObject({ isError: true });
    expect(clientService.executeAgentTool).not.toHaveBeenCalled();
  });

  it('handleToolCall get_video_analytics returns validation details when videoId missing', async () => {
    const result = await service.handleToolCall({
      arguments: {},
      name: 'get_video_analytics',
    });

    expect(result).toMatchObject({ isError: true });
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).toContain('videoId required');
    expect(result).toMatchObject({
      structuredContent: {
        code: 'validation_failed',
        errors: [{ field: 'videoId', message: 'videoId required' }],
        message: 'videoId required',
      },
    });
  });

  it('handleToolCall get_content_analytics reads a video like any other content', async () => {
    const result = await service.handleToolCall({
      arguments: { contentId: 'vid-1', contentType: 'video', timeRange: '30d' },
      name: 'get_content_analytics',
    });

    expect(clientService.executeAgentTool).toHaveBeenCalledWith(
      'get_analytics',
      { contentId: 'vid-1' },
    );
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).toContain('Analytics for video');
  });

  it('handleToolCall get_content_analytics article proxies to the agent executor', async () => {
    const result = await service.handleToolCall({
      arguments: { contentId: 'art-1', contentType: 'article' },
      name: 'get_content_analytics',
    });

    expect(clientService.executeAgentTool).toHaveBeenCalledWith(
      'get_analytics',
      { contentId: 'art-1' },
    );
    const text = (result as { content: { text: string }[] }).content[0].text;
    expect(text).toContain('lifetime numbers');
    expect(text).toContain('get_analytics');
  });

  it('handleToolCall get_content_analytics image proxies to the agent executor', async () => {
    const result = await service.handleToolCall({
      arguments: { contentId: 'img-1', contentType: 'image' },
      name: 'get_content_analytics',
    });

    expect(clientService.executeAgentTool).toHaveBeenCalledWith(
      'get_analytics',
      { contentId: 'img-1' },
    );
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).toContain('Analytics for image');
  });

  it('handleToolCall get_content_analytics surfaces an agent executor failure', async () => {
    clientService.executeAgentTool.mockResolvedValueOnce({
      creditsUsed: 0,
      error: 'Content art-404 not found',
      success: false,
    });

    const result = await service.handleToolCall({
      arguments: { contentId: 'art-404', contentType: 'article' },
      name: 'get_content_analytics',
    });

    expect(result).toMatchObject({ isError: true });
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).toContain('Content art-404 not found');
    expect(result).toMatchObject({
      structuredContent: { failure: { reason: 'UNKNOWN', detail: null } },
    });
  });

  it('handleToolCall get_content_analytics throws when contentType missing', async () => {
    const result = await service.handleToolCall({
      arguments: { contentId: 'art-1' },
      name: 'get_content_analytics',
    });

    expect(result).toMatchObject({ isError: true });
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).toContain('contentId and contentType required');
  });

  it.each([
    ['get_articles', 'searchArticles', 'articles', ' matching "AI"'],
  ] as const)(
    '%s preserves list and empty result text',
    async (name, method, noun, qualifier) => {
      clientService[method].mockResolvedValueOnce([
        { id: 'result-1', title: 'Result' },
      ]);
      expect(
        await service.handleToolCall({ name, arguments: { query: 'AI' } }),
      ).toMatchObject({
        content: [
          {
            type: 'text',
            text: `Found 1 ${noun}${qualifier}:\n\n- Result`,
          },
        ],
      });
      clientService[method].mockResolvedValueOnce([]);
      expect(
        await service.handleToolCall({ name, arguments: { query: 'AI' } }),
      ).toMatchObject({
        content: [{ type: 'text', text: `No ${noun} found${qualifier}.` }],
      });
    },
  );

  it('handleToolCall inspect_workflow uses bounded workflow client inspect', async () => {
    const result = await service.handleToolCall({
      arguments: { workflowId: 'wf-1' },
      name: 'inspect_workflow',
    });

    expect(clientService.inspectWorkflow).toHaveBeenCalledWith('wf-1');
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).toContain('System Flow');
  });

  it('handleToolCall duplicate_workflow duplicates without deleting or mutating the source', async () => {
    const result = await service.handleToolCall({
      arguments: { workflowId: 'wf-1' },
      name: 'duplicate_workflow',
    });

    expect(clientService.duplicateWorkflow).toHaveBeenCalledWith('wf-1');
    expect(result).toMatchObject({
      structuredContent: { data: { id: 'wf-copy-1' } },
    });
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).not.toContain('wf-copy-1');
  });

  it('checks a schedule asked for through manage_workflow', async () => {
    await service.handleToolCall({
      arguments: {
        action: 'schedule',
        input: {
          enabled: true,
          schedule: '0 9 * * *',
          workflowId: 'wf-copy-1',
        },
      },
      name: 'manage_workflow',
    });

    expect(clientService.readPublishApproval).toHaveBeenCalledWith(
      'set_workflow_schedule',
      expect.objectContaining({ workflowId: 'wf-copy-1' }),
    );
  });

  it('handleToolCall set_workflow_schedule forwards schedule enablement', async () => {
    const result = await service.handleToolCall({
      arguments: {
        enabled: true,
        schedule: '0 9 * * *',
        timezone: 'UTC',
        workflowId: 'wf-copy-1',
      },
      name: 'set_workflow_schedule',
    });

    expect(clientService.setWorkflowSchedule).toHaveBeenCalledWith(
      'wf-copy-1',
      {
        enabled: true,
        schedule: '0 9 * * *',
        timezone: 'UTC',
      },
    );
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).toContain('0 9 * * *');
  });

  it('handleToolCall get_workflow_runs returns workflow run history', async () => {
    const result = await service.handleToolCall({
      arguments: { limit: 5, workflowId: 'wf-1' },
      name: 'get_workflow_runs',
    });

    expect(clientService.listWorkflowRuns).toHaveBeenCalledWith({
      limit: 5,
      offset: undefined,
      status: undefined,
      trigger: undefined,
      workflowId: 'wf-1',
    });
    expect(result).toMatchObject({
      structuredContent: { data: [{ id: 'run-1' }] },
    });
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).not.toContain('run-1');
  });

  it('returns classified failure alongside the raw persisted workflow response', async () => {
    clientService.getWorkflowRun.mockResolvedValue({
      id: 'run-1',
      status: 'FAILED',
      error: 'HTTP 429',
    });
    const result = await service.handleToolCall({
      arguments: { runId: 'run-1' },
      name: 'get_workflow_run',
    });
    expect(result).toMatchObject({
      isError: true,
      structuredContent: { failure: { reason: 'RATE_LIMITED', detail: null } },
      content: [{ text: expect.stringContaining('HTTP 429') }],
    });
  });

  it('handleToolCall get_workflow_run inspects one workflow run', async () => {
    const result = await service.handleToolCall({
      arguments: { runId: 'run-1' },
      name: 'get_workflow_run',
    });

    expect(clientService.getWorkflowRun).toHaveBeenCalledWith('run-1');
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).toContain('Completed');
  });

  it('handleToolCall get_social_conversations forwards bounded filters', async () => {
    const result = await service.handleToolCall({
      arguments: {
        limit: 5,
        needsReview: true,
        platform: 'youtube',
        status: 'open',
      },
      name: 'get_social_conversations',
    });

    expect(clientService.listSocialConversations).toHaveBeenCalledWith(
      expect.objectContaining({
        limit: 5,
        needsReview: true,
        platform: 'youtube',
        status: 'open',
      }),
    );
    expect(result).toMatchObject({
      structuredContent: { data: { conversations: [{ id: 'conv-1' }] } },
    });
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).not.toContain('conv-1');
  });

  it('handleToolCall get_social_conversation includes recent messages by default', async () => {
    const result = await service.handleToolCall({
      arguments: { conversationId: 'conv-1', limit: 10 },
      name: 'get_social_conversation',
    });

    expect(clientService.getSocialConversation).toHaveBeenCalledWith('conv-1', {
      includeMessages: true,
      limit: 10,
    });
    expect(result).toMatchObject({
      structuredContent: { data: { messages: [{ id: 'msg-1' }] } },
    });
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).not.toContain('msg-1');
  });

  it('handleToolCall create_social_reply_draft records provenance without external send approval', async () => {
    const result = await service.handleToolCall({
      arguments: {
        conversationId: 'conv-1',
        text: 'Thanks for the comment',
        workflowRunId: 'workflow-run-1',
      },
      name: 'create_social_reply_draft',
    });

    expect(clientService.createSocialReplyDraft).toHaveBeenCalledWith(
      'conv-1',
      {
        idempotencyKey: undefined,
        messageType: undefined,
        recipientId: undefined,
        text: 'Thanks for the comment',
        workflowRunId: 'workflow-run-1',
      },
    );
    expect(clientService.createApproval).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      structuredContent: { data: { id: 'msg-draft' } },
    });
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).not.toContain('msg-draft');
  });

  it('handleToolCall reject_social_draft updates review state without external send approval', async () => {
    const result = await service.handleToolCall({
      arguments: {
        conversationId: 'conv-1',
        messageId: 'msg-draft',
        reason: 'Needs a softer tone',
      },
      name: 'reject_social_draft',
    });

    expect(clientService.rejectSocialDraft).toHaveBeenCalledWith(
      'conv-1',
      'msg-draft',
      'Needs a softer tone',
    );
    expect(clientService.createApproval).not.toHaveBeenCalled();
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).toContain('Rejected');
  });

  it('handleToolCall post_social_reply queues approval before external publishing', async () => {
    const result = await service.handleToolCall({
      arguments: {
        conversationId: 'conv-1',
        text: 'Posting publicly',
        workflowRunId: 'workflow-run-1',
      },
      name: 'post_social_reply',
    });

    expect(clientService.createApproval).toHaveBeenCalledWith(
      'post_social_reply',
      {
        conversationId: 'conv-1',
        text: 'Posting publicly',
        workflowRunId: 'workflow-run-1',
      },
    );
    expect(clientService.postSocialReply).not.toHaveBeenCalled();
    expect(
      (result as { content: { text: string }[] }).content[0].text,
    ).toContain('requires approval');
  });

  it('handleToolCall send_social_dm queues approval before external messaging', async () => {
    await service.handleToolCall({
      arguments: {
        conversationId: 'conv-1',
        recipientId: 'viewer-1',
        text: 'Private follow-up',
      },
      name: 'send_social_dm',
    });

    expect(clientService.createApproval).toHaveBeenCalledWith(
      'send_social_dm',
      {
        conversationId: 'conv-1',
        recipientId: 'viewer-1',
        text: 'Private follow-up',
      },
    );
    expect(clientService.sendSocialDm).not.toHaveBeenCalled();
  });

  describe('role gating', () => {
    // NOTE: actual deny/allow enforcement is covered by
    // tool-registry.role.integration.spec.ts using the REAL checkToolRole.
    // Here checkToolRole is mocked, so we only assert the gate is *invoked*
    // for role-gated tools and *skipped* for ungated ones.
    it('invokes the role gate with the request role for a role-gated tool', async () => {
      const adminScoped = new ToolRegistryService(
        clientService as unknown as ClientService,
        logger,
        'admin',
      );

      await adminScoped.handleToolCall({
        arguments: { workflowId: 'wf-1' },
        name: 'get_workflow_status',
      });

      expect(McpAuthGuard.checkToolRole).toHaveBeenCalledWith('admin', 'admin');
    });

    it('does not gate tools without a requiredRole', async () => {
      await service.handleToolCall({
        arguments: { query: 'workflows' },
        name: 'find_tools',
      });

      expect(McpAuthGuard.checkToolRole).not.toHaveBeenCalled();
    });
  });

  it('returns a readable profile message with IDs only in structured data', async () => {
    const data = {
      profile: {
        isOnboardingCompleted: true,
        organizationId: 'org-private',
        role: 'user',
        userId: 'user-private',
      },
    };
    clientService.canSwitchOrganizations.mockResolvedValue(false);
    clientService.executeAgentTool.mockResolvedValueOnce({
      creditsUsed: 0,
      data,
      success: true,
    });
    const result = await service.handleToolCall({
      arguments: { include: ['profile'] },
      name: 'get_account',
    });
    expect(result).toMatchObject({
      content: [
        {
          type: 'text',
          text: 'Connected to Genfeed.\nRole: User\nAccount setup: Complete',
        },
      ],
      structuredContent: { data },
    });
    expect(result).toHaveProperty('structuredContent.genfeedCards');
  });

  it('handleToolCall get_account proxies through executeAgentTool', async () => {
    const result = await service.handleToolCall({
      arguments: {},
      name: 'get_account',
    });

    expect(clientService.executeAgentTool).toHaveBeenCalledWith(
      'get_account',
      { includeLogo: true },
      undefined,
    );
    expect(result).toMatchObject({
      structuredContent: { data: { name: 'get_account' } },
    });
  });

  it('handleToolCall get_account returns readable non-zero usage', async () => {
    clientService.executeAgentTool.mockResolvedValueOnce({
      creditsUsed: 0,
      data: {
        credits: { balance: 88 },
        usage: {
          breakdown: [{ amount: 12, count: 3, source: 'image' }],
          currentBalance: 88,
          trendPercentage: 5,
          usage30Days: 40,
          usage7Days: 12,
        },
      },
      success: true,
    });

    const result = await service.handleToolCall({
      arguments: {},
      name: 'get_account',
    });

    expect(result).toHaveProperty('structuredContent.genfeedCards');
    const text = (result as { content: { text: string }[] }).content[0].text;
    expect(text).toContain('Credits available: 88');
    expect(text).toContain('Credits used in the last 7 days: 12');
    expect(text).toContain('Credits used in the last 30 days: 40');
    expect(text).toContain('Usage change (%): 5');
  });

  it('handleToolCall get_account sends an unpaid organization to its own payment page', async () => {
    clientService.executeAgentTool.mockResolvedValueOnce({
      creditsUsed: 0,
      data: {
        profile: {
          needsFirstPayment: true,
          organizationSlug: 'acme',
          role: 'owner',
        },
      },
      success: true,
    });

    const result = await service.handleToolCall({
      arguments: {},
      name: 'get_account',
    });

    const text = (result as { content: { text: string }[] }).content[0].text;
    expect(text).toContain(
      `(${getPublicAppUrl()}/onboarding/plans?organization=acme)`,
    );
  });

  it('handleToolCall throws for unknown tool and returns error', async () => {
    const result = await service.handleToolCall({
      arguments: {},
      name: 'does_not_exist',
    });

    expect(result).toMatchObject({ isError: true });
  });

  it('handleToolCall create_article_draft saves the draft without an approval', async () => {
    const args = {
      content: '<p>Full content</p>',
      label: 'AI News',
      slug: 'ai-news',
      summary: 'Verified',
    };
    await service.handleToolCall({
      arguments: args,
      name: 'create_article_draft',
    });

    expect(clientService.createApproval).not.toHaveBeenCalled();
    expect(clientService.createArticleDraft).toHaveBeenCalledWith(args);
  });

  it('handleResourceRead returns video analytics for analytics URI', async () => {
    const result = await service.handleResourceRead({
      uri: 'genfeed://analytics/videos',
    });

    expect(JSON.stringify(logger.debug.mock.calls)).not.toContain(
      'genfeed://analytics/videos',
    );
    expect(clientService.listVideoPerformance).toHaveBeenCalled();
    expect((result as { contents: { uri: string }[] }).contents[0].uri).toBe(
      'genfeed://analytics/videos',
    );
  });

  it('handleResourceRead returns the public agent guide without API access', async () => {
    const result = await service.handleResourceRead({
      uri: McpResourceUri.AGENT_GUIDE,
    });

    expect(
      (result as { contents: { text: string }[] }).contents[0].text,
    ).toContain('# Genfeed agent guide');
    expect(clientService.listVideoPerformance).not.toHaveBeenCalled();
    expect(clientService.executeAgentTool).not.toHaveBeenCalled();
  });

  it('handleResourceRead serves the current card view for a URI from an earlier build', async () => {
    const stale = 'ui://genfeed/content-cards-v5-0123456789ab.html';
    const result = (await service.handleResourceRead({ uri: stale })) as {
      contents: { mimeType: string; text: string; uri: string }[];
    };

    expect(result.contents[0]).toMatchObject({
      mimeType: 'text/html;profile=mcp-app',
      uri: stale,
    });
    expect(result.contents[0].text).toContain('Genfeed content');
  });

  it('lets cards load shared assets when another CDN is configured', async () => {
    const custom = new ToolRegistryService(
      {} as ClientService,
      logger,
      undefined,
      asConfigService({
        get: (key: string) =>
          key === 'GENFEEDAI_CDN_URL' ? 'https://media.example.com' : undefined,
      }),
    );
    const result = await custom.handleResourceRead({
      uri: McpResourceUri.CONTENT_CARDS,
    });

    expect(result.contents[0]).toMatchObject({
      _meta: {
        ui: {
          csp: {
            resourceDomains: expect.arrayContaining([
              'https://cdn.genfeed.ai',
              'https://media.example.com',
            ]),
          },
        },
      },
    });
  });

  it('handleResourceRead returns the organization overview', async () => {
    clientService.executeAgentTool.mockResolvedValueOnce({
      creditsUsed: 0,
      data: { overview: { totalViews: 9999 }, period: '30d' },
      success: true,
    });

    const result = await service.handleResourceRead({
      uri: 'genfeed://analytics/organization',
    });

    expect(
      JSON.parse((result as { contents: { text: string }[] }).contents[0].text),
    ).toEqual({ overview: { totalViews: 9999 }, period: '30d' });
  });

  it('handleResourceRead fails when the organization overview does', async () => {
    clientService.executeAgentTool.mockResolvedValueOnce({
      creditsUsed: 0,
      success: false,
    });

    await expect(
      service.handleResourceRead({ uri: 'genfeed://analytics/organization' }),
    ).rejects.toThrow('Organization analytics are unavailable.');
  });

  it('handleResourceRead throws for unknown URI', async () => {
    await expect(
      service.handleResourceRead({ uri: 'genfeed://unknown' }),
    ).rejects.toThrow('Unknown resource');
  });

  it('logs error when proxy executor throws', async () => {
    clientService.executeAgentTool.mockRejectedValueOnce(new Error('API down'));

    await service.handleToolCall({
      arguments: {},
      name: 'get_account',
    });

    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('get_account'),
      expect.any(Error),
      {},
    );
  });

  it('logs a held-post refusal as a warning, not an error', async () => {
    clientService.executeAgentTool.mockRejectedValueOnce(
      new McpUpstreamError(
        'This post is held: it breaks the brand Policy. A member must approve it in the app before it can publish.',
        { body: { errors: [{ code: 'brand_policy_held' }] }, status: 409 },
      ),
    );

    const result = await service.handleToolCall({
      arguments: {},
      name: 'get_account',
    });

    expect(result).toMatchObject({ isError: true });
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('get_account'),
      expect.objectContaining({
        errorName: expect.any(String),
        status: 409,
      }),
    );
    expect(logger.error).not.toHaveBeenCalled();
  });
});
