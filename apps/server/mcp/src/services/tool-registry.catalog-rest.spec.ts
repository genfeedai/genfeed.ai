import { MCP_CATALOG_TOOL_NAMES } from '@genfeedai/actions';
import { GENERATION_TOOL_TIMEOUT_MS } from '@genfeedai/mcp-kit';
import { createMockLogger } from '@libs/logger/logger.mock';
import { ClientService } from '@mcp/services/client.service';
import {
  asMergedToolCall,
  createEndpointRegistries,
} from '@mcp/services/tool-registry.endpoints.testing';
import type { ToolRegistryService } from '@mcp/services/tool-registry.service';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';

/**
 * Covers the MCP catalog REST handlers (content, analytics,
 * workflow-status). Each case is exercised through the public
 * `handleToolCall` path so the classifier, the role check and the response
 * formatting all run together. `create_article_draft` is approval-gated, so it
 * is reached through the `resolve_approval` execution path instead.
 */
const CATALOG_REST_NAMES = [
  'get_video_analytics',
  'create_article_draft',
  'update_article_draft',
  'get_article_preview',
  'publish_article',
  'get_articles',
  'get_workflow_status',
  'get_workflow_templates',
  'get_content_analytics',
  'get_linkedin_connection_status',
  'get_linkedin_analytics',
];

const APPROVAL_GATED_NAMES = [
  'create_post',
  'create_article_draft',
  'publish_article',
  'generate_turbo_content',
  'start_brand_interview',
  'submit_brand_interview_answer',
  'skip_brand_interview_question',
  'approve_social_draft',
  'post_social_reply',
  'send_social_dm',
  'analyze_clipper_project',
  'run_clipper',
  'create_ad_remix_workflow',
  'create_instagram_remix_workflow',
  'create_scheduled_release',
  'update_scheduled_release',
  'control_scheduled_release',
  'install_skills_pro_skill',
];

const APPROVAL_GATED = new Set<string>(APPROVAL_GATED_NAMES);

const MOCK_TOOLS = new Map(
  [
    ...CATALOG_REST_NAMES,
    ...APPROVAL_GATED_NAMES,
    'generate',
    'generate_content',
    'get_generation_options',
    'transform_media',
    'create_brand_from_url',
    'get_brand_scan_status',
    'resolve_approval',
    ...MCP_CATALOG_TOOL_NAMES,
  ].map((name) => [
    name,
    {
      mutationPolicy: APPROVAL_GATED.has(name)
        ? ('approval-required' as const)
        : undefined,
      name,
      parameters: { properties: {}, required: [], type: 'object' },
      surfaces: { mcp: true },
    },
  ]),
);

vi.mock('@genfeedai/actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/actions')>();
  return {
    ...actual,
    getToolByName: vi.fn((name: string) => MOCK_TOOLS.get(name)),
    getToolsForSurface: vi.fn(
      (surface: Parameters<typeof actual.getToolsForSurface>[0]) =>
        surface === 'mcp'
          ? [...MOCK_TOOLS.values()]
          : actual.getToolsForSurface(surface),
    ),
    toMcpTools: vi.fn((tools) => tools),
  };
});

vi.mock('@mcp/guards/mcp-auth.guard', () => ({
  McpAuthGuard: { checkToolRole: vi.fn() },
}));

function build() {
  const client = {
    attachApprovalResult: vi.fn().mockResolvedValue({ id: 'apr-1' }),
    claimApprovalExecution: vi.fn().mockResolvedValue(true),
    isApprovalRequired: vi.fn().mockResolvedValue(true),
    runConfirmed: vi.fn(async (work: () => Promise<unknown>) => work()),
    runYoutubeApproved: vi.fn(
      async (_approvalId: string, work: () => Promise<unknown>) => work(),
    ),
    createApproval: vi
      .fn()
      .mockImplementation((toolName: string) =>
        Promise.resolve({ id: 'apr-1', status: 'PENDING', toolName }),
      ),
    updateArticle: vi.fn().mockResolvedValue({
      id: 'article-2',
      status: 'DRAFT',
      title: 'Renamed guide',
    }),
    createArticleDraft: vi.fn().mockResolvedValue({
      id: 'article-2',
      status: 'DRAFT',
      title: 'Reviewed guide',
    }),
    getArticlePreview: vi.fn().mockResolvedValue({
      url: 'https://genfeed.ai/articles/reviewed-guide?previewToken=private',
      expiresInSeconds: 3600,
    }),
    publishArticle: vi.fn().mockResolvedValue({
      id: 'article-2',
      status: 'PUBLISHED',
      title: 'Reviewed guide',
    }),
    executeAgentTool: vi
      .fn()
      .mockResolvedValue({ data: { id: 'image-1' }, success: true }),
    getArticle: vi.fn().mockResolvedValue({
      content: 'Long form body',
      createdAt: '2026-08-01T00:00:00.000Z',
      id: 'article-1',
      status: 'published',
      title: 'AI News',
      wordCount: 820,
    }),
    getLinkedInAnalytics: vi
      .fn()
      .mockResolvedValue({ impressions: 4200, reactions: 88 }),
    getLinkedInConnectionStatus: vi
      .fn()
      .mockResolvedValue({ connected: true, profile: 'in/genfeed' }),
    getWorkflowStatus: vi.fn().mockResolvedValue({
      id: 'workflow-1',
      lastRunAt: '2026-08-01T00:00:00.000Z',
      name: 'Daily digest',
      nextRunAt: '2026-08-09T00:00:00.000Z',
      nodeCount: 3,
      status: 'RUNNING',
      version: 4,
    }),
    listWorkflowTemplates: vi.fn().mockResolvedValue([
      {
        category: 'content',
        description: 'Daily digest generator',
        estimate: { credits: 5, status: 'quoted', unpricedNodeIds: [] },
        id: 'template-1',
        inputs: [
          { key: 'topic', label: 'Topic', required: true, type: 'text' },
        ],
        name: 'Digest',
        outputs: ['post'],
        variations: 1,
      },
    ]),
    getApproval: vi.fn(),
    resolveApproval: vi.fn(),
    searchArticles: vi.fn().mockResolvedValue([{ id: 'article-1' }]),
  };
  const logger = createMockLogger();
  const registry = createEndpointRegistries(
    client as unknown as ClientService,
    logger,
    'admin',
  );
  return { client, logger, registry };
}

type ToolResult = {
  structuredContent?: {
    data: unknown;
    genfeedCards?: { cards: unknown[]; title: string };
  };
  content: { text: string }[];
  isError?: boolean;
};

async function callTool(
  registry: Pick<ToolRegistryService, 'handleToolCall'>,
  name: string,
  args: Record<string, unknown> = {},
): Promise<ToolResult> {
  return (await registry.handleToolCall(
    asMergedToolCall({ arguments: args, name }),
  )) as ToolResult;
}

describe('ToolRegistryService — boot-time drift guard', () => {
  it('validates dispatch coverage on module init', () => {
    const { registry } = build();

    expect(() => registry.onModuleInit()).not.toThrow();
  });
});

describe('catalog REST handlers — video', () => {
  it('reports the numbers of the post that published the video', async () => {
    const { client, registry } = build();
    client.executeAgentTool.mockResolvedValueOnce({
      data: { contentId: 'video-1', summary: { totalViews: 1200 } },
      success: true,
    });

    const result = await callTool(registry, 'get_video_analytics', {
      videoId: 'video-1',
    });

    expect(client.executeAgentTool).toHaveBeenCalledWith('get_analytics', {
      contentId: 'video-1',
    });
    expect(result.content[0].text).toContain('1,200');
  });

  it('shows the card of the channels the video was posted to', async () => {
    const { client, registry } = build();
    client.executeAgentTool.mockResolvedValueOnce({
      data: { channels: [] },
      nextActions: [
        {
          description: 'Across all channels: 1K views.',
          id: 'content-analytics-video-1',
          posts: [
            {
              id: 'a',
              platform: 'instagram',
              source: 'own',
              title: 'Morning routine',
              views: 900,
            },
            {
              id: 'b',
              platform: 'tiktok',
              source: 'own',
              title: 'Morning routine',
              views: 100,
            },
          ],
          title: 'Content analytics',
          type: 'post_list_card',
        },
      ],
      success: true,
    });

    const result = await callTool(registry, 'get_video_analytics', {
      videoId: 'video-1',
    });

    expect(result.content[0].text).toContain('Across all channels: 1K views.');
    expect(result.content[0].text).toContain('Instagram');
    expect(result.content[0].text).toContain('TikTok');
  });

  it('says a failed read failed instead of showing zeros', async () => {
    const { client, registry } = build();
    client.executeAgentTool.mockRejectedValueOnce(
      new McpUpstreamError('Failed to execute get_analytics', { status: 503 }),
    );

    const result = await callTool(registry, 'get_video_analytics', {
      videoId: 'video-1',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain(
      'Analytics are unavailable right now.',
    );
  });

  it('keeps the reason when the API refuses the read', async () => {
    const { client, registry } = build();
    client.executeAgentTool.mockRejectedValueOnce(
      new McpUpstreamError('This brand is not assigned to you.', {
        status: 403,
      }),
    );

    const result = await callTool(registry, 'get_video_analytics', {
      videoId: 'video-1',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).not.toContain('unavailable');
  });

  it('requires a videoId for analytics', async () => {
    const { client, registry } = build();

    const result = await callTool(registry, 'get_video_analytics', {});

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('videoId required');
    expect(client.executeAgentTool).not.toHaveBeenCalled();
  });
});

describe('catalog REST handlers — articles', () => {
  it('saves an article draft at once and publishes only once the agent confirms', async () => {
    const { client, registry } = build();
    const draft = {
      label: 'Reviewed guide',
      slug: 'reviewed-guide',
      summary: 'Verified',
      content: '<p>Full content</p>',
    };
    await callTool(registry, 'create_article_draft', draft);
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.createArticleDraft).toHaveBeenCalledWith(draft);

    const result = await callTool(registry, 'publish_article', {
      articleId: 'article-2',
    });
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.publishArticle).not.toHaveBeenCalled();
    expect(result.content[0].text).toContain('Nothing was published');

    await callTool(registry, 'publish_article', {
      articleId: 'article-2',
      confirmed: true,
    });
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(client.publishArticle).toHaveBeenCalledWith('article-2', undefined);
  });

  it('creates an article in the brand it names', async () => {
    const { client, registry } = build();
    const draft = {
      brandId: 'brand-2',
      content: '<p>Full content</p>',
      coverImageUrl: 'https://cdn.genfeed.ai/assets/cover.jpg',
      label: 'Reviewed guide',
      slug: 'reviewed-guide',
      summary: 'Verified',
    };
    await callTool(registry, 'create_article_draft', draft);
    expect(client.createArticleDraft).toHaveBeenCalledWith(draft);
  });

  it('updates only the article fields it is given, including the cover and inline images', async () => {
    const { client, registry } = build();
    const result = await callTool(registry, 'update_article_draft', {
      articleId: 'article-2',
      brandId: 'brand-2',
      content: '<p>Hi</p><img src="https://cdn.genfeed.ai/assets/inline.jpg">',
      coverImageUrl: 'https://cdn.genfeed.ai/assets/cover.jpg',
    });
    expect(client.updateArticle).toHaveBeenCalledWith({
      articleId: 'article-2',
      brandId: 'brand-2',
      content: '<p>Hi</p><img src="https://cdn.genfeed.ai/assets/inline.jpg">',
      coverImageUrl: 'https://cdn.genfeed.ai/assets/cover.jpg',
    });
    expect(client.publishArticle).not.toHaveBeenCalled();
    expect(result.content[0].text).toContain('was not published');
  });

  it('moves an article to a Tuesday or Thursday publication date without publishing it', async () => {
    const { client, registry } = build();
    const result = await callTool(registry, 'update_article_draft', {
      articleId: 'article-2',
      publishedAt: '2026-11-17T08:00:00Z',
    });
    expect(client.updateArticle.mock.calls).toEqual([
      [{ articleId: 'article-2', publishedAt: '2026-11-17T08:00:00.000Z' }],
    ]);
    expect(result.isError).toBeUndefined();
  });

  it.each([
    { articleId: 'article-2' },
    { articleId: 'article-2', coverImageUrl: 'http://cdn.genfeed.ai/c.jpg' },
    { articleId: 'article-2', slug: 'Not A Slug' },
    { articleId: 'article-2', publishedAt: '2026-11-20T08:00:00Z' },
    { articleId: 'article-2', publishedAt: 'next tuesday' },
  ])(
    'refuses an article update that changes nothing valid: %j',
    async (args) => {
      const { client, registry } = build();
      const result = await callTool(registry, 'update_article_draft', args);
      expect(client.updateArticle).not.toHaveBeenCalled();
      expect(result.isError).toBe(true);
    },
  );

  it('saves full reviewed HTML when draft creation is approved', async () => {
    const { client, registry } = build();
    const args = {
      label: 'Reviewed guide',
      slug: 'reviewed-guide',
      summary: 'Verified',
      content: '<p>Full content</p>',
    };
    client.getApproval.mockResolvedValue({
      arguments: args,
      id: 'apr-1',
      status: 'APPROVED',
      toolName: 'create_article_draft',
    });
    const result = await callTool(registry, 'resolve_approval', {
      approvalId: 'apr-1',
      decision: 'approve',
    });
    expect(client.createArticleDraft).toHaveBeenCalledWith(args);
    expect(client.publishArticle).not.toHaveBeenCalled();
    expect(result.content[0].text).toContain('saved as a draft');
  });

  it('publishes only after approval without forwarding new content', async () => {
    const { client, registry } = build();
    client.getApproval.mockResolvedValue({
      arguments: { articleId: 'article-2' },
      id: 'apr-1',
      status: 'APPROVED',
      toolName: 'publish_article',
    });
    const result = await callTool(registry, 'resolve_approval', {
      approvalId: 'apr-1',
      decision: 'approve',
    });
    expect(client.publishArticle).toHaveBeenCalledWith('article-2', undefined);
    expect(result.content[0].text).toContain('PUBLISHED');
  });

  it('returns a private preview through the read handler', async () => {
    const { client, registry } = build();
    const result = await callTool(registry, 'get_article_preview', {
      articleId: 'article-2',
    });
    expect(client.getArticlePreview).toHaveBeenCalledWith(
      'article-2',
      undefined,
    );
    expect(client.createApproval).not.toHaveBeenCalled();
    expect(result.structuredContent?.data).toMatchObject({
      expiresInSeconds: 3600,
    });
  });

  it('searches articles and links the result list', async () => {
    const { client, registry } = build();

    const result = await callTool(registry, 'get_articles', {
      category: 'news',
      limit: 5,
      query: 'ai video',
    });

    expect(client.searchArticles).toHaveBeenCalledWith({
      category: 'news',
      limit: 5,
      query: 'ai video',
    });
    expect(result.content[0].text).toContain(
      'Found 1 articles matching "ai video"',
    );
    expect(result.structuredContent?.genfeedCards?.cards).toHaveLength(1);
    expect(result).not.toHaveProperty('component');
  });

  it('reports an empty article search', async () => {
    const { client, registry } = build();
    client.searchArticles.mockResolvedValue([]);

    const result = await callTool(registry, 'get_articles', {
      query: 'nothing',
    });

    expect(result.content[0].text).toBe(
      'No articles found matching "nothing".',
    );
  });

  it('requires exactly one of articleId or query', async () => {
    const { client, registry } = build();

    const neither = await callTool(registry, 'get_articles', {});
    const both = await callTool(registry, 'get_articles', {
      articleId: 'article-1',
      query: 'ai video',
    });

    for (const result of [neither, both]) {
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(
        'Pass exactly one of articleId or query',
      );
    }
    expect(client.getArticle).not.toHaveBeenCalled();
    expect(client.searchArticles).not.toHaveBeenCalled();
  });

  it('renders a single article with a content preview', async () => {
    const { client, registry } = build();

    const result = await callTool(registry, 'get_articles', {
      articleId: 'article-1',
    });

    expect(client.getArticle).toHaveBeenCalledWith('article-1', undefined);
    expect(client.searchArticles).not.toHaveBeenCalled();
    expect(result.content[0].text).toContain('Article: AI News');
    expect(result.content[0].text).toContain('Long form body');
  });

  it.each([
    { articleId: 'article-1', query: '' },
    { articleId: 'article-1', query: null },
    { articleId: '', query: 'ai video' },
    { articleId: 123, query: 'ai video' },
    { articleId: '   ' },
    { query: '\t\n' },
  ])(
    'rejects invalid article selectors before any API request: %j',
    async (args) => {
      const { client, registry } = build();
      const result = await callTool(registry, 'get_articles', args);
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(
        'Pass exactly one of articleId or query',
      );
      expect(client.getArticle).not.toHaveBeenCalled();
      expect(client.searchArticles).not.toHaveBeenCalled();
    },
  );

  it('rejects search-only fields when fetching one article', async () => {
    const { client, registry } = build();

    for (const extra of [{ category: 'news' }, { limit: 5 }]) {
      const result = await callTool(registry, 'get_articles', {
        articleId: 'article-1',
        ...extra,
      });

      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain(
        'category and limit apply only to a query search',
      );
    }
    expect(client.getArticle).not.toHaveBeenCalled();
  });
});

describe('catalog REST handlers — workflows', () => {
  it('renders workflow status with its pinned version and node count', async () => {
    const { client, registry } = build();

    const result = await callTool(registry, 'get_workflow_status', {
      workflowId: 'workflow-1',
    });

    expect(client.getWorkflowStatus).toHaveBeenCalledWith('workflow-1');
    expect(result.content[0].text).toContain('Version: 4');
    expect(result.content[0].text).toContain('Nodes: 3');
    expect(result.content[0].text).toContain('Workflow Status: Daily digest');
  });

  it('falls back to N/A and Never when the workflow has not run', async () => {
    const { client, registry } = build();
    client.getWorkflowStatus.mockResolvedValue({
      id: 'workflow-2',
      name: 'Idle',
      status: 'IDLE',
    });

    const result = await callTool(registry, 'get_workflow_status', {
      workflowId: 'workflow-2',
    });

    expect(result.content[0].text).toContain('Version: N/A');
    expect(result.content[0].text).toContain('Nodes: 0');
    expect(result.content[0].text).toContain('Last Run: Never');
    expect(result.content[0].text).toContain('Next Run: Not scheduled');
  });

  it('requires a workflowId', async () => {
    const { registry } = build();

    const result = await callTool(registry, 'get_workflow_status', {});

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('workflowId required');
  });

  it('lists workflow templates with their credit cost', async () => {
    const { registry } = build();

    const result = await callTool(registry, 'get_workflow_templates', {});

    expect(result.content[0].text).toContain('Available Workflow Templates');
    expect(result.content[0].text).toContain('Digest');
    expect(result.content[0].text).toContain('Credits: 5');
    expect(result.content[0].text).toContain('Inputs: topic (text, required)');
    expect(result.content[0].text).toContain('Outputs: post');
  });

  it('says the price depends on the run when no step could be priced', async () => {
    const { client, registry } = build();
    client.listWorkflowTemplates.mockResolvedValue([
      {
        category: 'content',
        description: 'Router picks the model',
        estimate: {
          credits: null,
          status: 'unavailable',
          unpricedNodeIds: ['image'],
        },
        id: 'template-2',
        inputs: [],
        name: 'Routed',
        outputs: [],
        variations: 1,
      },
    ]);

    const result = await callTool(registry, 'get_workflow_templates', {});

    expect(result.content[0].text).toContain(
      'Credits: price depends on the run',
    );
  });

  it('reports an empty template catalog', async () => {
    const { client, registry } = build();
    client.listWorkflowTemplates.mockResolvedValue([]);

    const result = await callTool(registry, 'get_workflow_templates', {});

    expect(result.content[0].text).toBe('No workflow templates available.');
  });
});

describe('catalog REST handlers — LinkedIn', () => {
  it('returns the LinkedIn connection status verbatim', async () => {
    const { client, registry } = build();

    const result = await callTool(
      registry,
      'get_linkedin_connection_status',
      {},
    );

    expect(client.getLinkedInConnectionStatus).toHaveBeenCalled();
    expect(result.content[0].text).toContain('in/genfeed');
  });

  it('defaults LinkedIn analytics to a 7d window', async () => {
    const { client, registry } = build();

    const result = await callTool(registry, 'get_linkedin_analytics', {
      contentId: 'content-1',
    });

    expect(client.getLinkedInAnalytics).toHaveBeenCalledWith('content-1', '7d');
    expect(result.content[0].text).toContain('4,200');
  });

  it('honours an explicit LinkedIn analytics range', async () => {
    const { client, registry } = build();

    await callTool(registry, 'get_linkedin_analytics', {
      contentId: 'content-1',
      timeRange: '90d',
    });

    expect(client.getLinkedInAnalytics).toHaveBeenCalledWith(
      'content-1',
      '90d',
    );
  });

  it('requires a contentId for LinkedIn analytics', async () => {
    const { registry } = build();

    const result = await callTool(registry, 'get_linkedin_analytics', {});

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('contentId is required');
  });
});

describe('ToolRegistryService — agent result mapping', () => {
  it.each([
    [
      'edit',
      {
        brandId: 'brand-1',
        imageId: 'image-1',
        operation: 'edit',
        prompt: 'Change the sign',
      },
    ],
    [
      'reframe',
      {
        aspectRatio: '9:16',
        brandId: 'brand-1',
        imageId: 'image-1',
        operation: 'reframe',
      },
    ],
    [
      'upscale',
      {
        brandId: 'brand-1',
        imageUrl: 'https://cdn.example.com/a.png',
        operation: 'upscale',
      },
    ],
    [
      'merge',
      { brandId: 'brand-1', ids: ['clip-1', 'clip-2'], operation: 'merge' },
    ],
  ])(
    'proxies transform_media %s through the agent executor with no MCP-side handler',
    async (_operation, args) => {
      const { client, registry } = build();

      const result = await callTool(registry, 'transform_media', args);

      expect(client.executeAgentTool).toHaveBeenCalledWith(
        'transform_media',
        args,
        undefined,
        GENERATION_TOOL_TIMEOUT_MS,
      );
      expect(client.createApproval).not.toHaveBeenCalled();
      expect(result.isError).toBeUndefined();
    },
  );

  it('renders a transform_media result as the card kind the executor reports', async () => {
    const { client, registry } = build();
    client.executeAgentTool.mockResolvedValue({
      data: { id: 'merged-1', kind: 'video', status: 'processing' },
      success: true,
    });

    const result = await callTool(registry, 'transform_media', {
      brandId: 'brand-1',
      ids: ['clip-1', 'clip-2'],
      operation: 'merge',
    });

    expect(result.structuredContent?.genfeedCards?.cards[0]).toMatchObject({
      id: 'merged-1',
      kind: 'video',
    });
  });

  it.each([
    [
      'generate_content',
      { brandId: 'brand-1', topic: 'Launch week', type: 'post' },
      [GENERATION_TOOL_TIMEOUT_MS],
    ],
    ['get_generation_options', { type: 'image' }, []],
  ])('proxies %s through the agent executor', async (name, args, budget) => {
    const { client, registry } = build();

    await callTool(registry, name, args);

    expect(client.executeAgentTool).toHaveBeenCalledWith(
      name,
      args,
      undefined,
      ...budget,
    );
    expect(client.createApproval).not.toHaveBeenCalled();
  });

  it('routes a Turbo audio duration quote through catalog options without approval', async () => {
    const { client, registry } = build();
    const input = {
      type: 'avatar',
      duration: 11,
      modelKey: 'heygen/heygen-avatar-6-turbo',
    };
    client.executeAgentTool.mockResolvedValue({
      success: true,
      data: {
        cost: {
          estimate: {
            status: 'estimated',
            billingMode: 'byok',
            credits: 0,
            provider: 'heygen',
            providerEstimateUsd: 1.23,
          },
        },
      },
    });
    const result = await callTool(registry, 'get_generation_catalog', {
      action: 'options',
      input,
    });
    expect(result.structuredContent?.genfeedCards?.cards[0]).toMatchObject({
      facts: expect.arrayContaining([
        { label: 'Model', value: input.modelKey },
        { label: 'Length', value: '11s' },
        { label: 'HeyGen estimate', value: 'USD 1.23' },
        { label: 'Billing', value: 'HeyGen account (BYOK)' },
      ]),
      metrics: expect.arrayContaining([
        expect.objectContaining({ label: 'Estimated credits', value: '0' }),
      ]),
    });
    expect(client.createApproval).not.toHaveBeenCalled();
  });

  it('summarises the settings the caller asked for on the generation options card', async () => {
    const { client, registry } = build();
    client.executeAgentTool.mockResolvedValue({
      data: {
        models: [{ key: 'video-model', label: 'Video model', type: 'video' }],
      },
      success: true,
    });

    const result = await callTool(registry, 'get_generation_options', {
      aspectRatio: '9:16',
      duration: 8,
      modelKey: 'video-model',
      type: 'video',
    });

    expect(result.structuredContent?.genfeedCards?.cards[0]).toMatchObject({
      facts: expect.arrayContaining([
        { label: 'Model', value: 'Video model' },
        { label: 'Length', value: '8s' },
        { label: 'Aspect ratio', value: '9:16' },
      ]),
    });
  });

  it('maps a failed agent tool result to an MCP error', async () => {
    const { client, registry } = build();
    client.executeAgentTool.mockResolvedValue({
      error: 'model unavailable',
      success: false,
    });

    const result = await callTool(registry, 'generate', {
      brandId: 'brand-1',
      prompt: 'a cat',
      type: 'image',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Error: model unavailable');
  });

  it('falls back to a generic message when the failure has no error text', async () => {
    const { client, registry } = build();
    client.executeAgentTool.mockResolvedValue({ success: false });

    const result = await callTool(registry, 'generate', {
      brandId: 'brand-1',
      prompt: 'a cat',
      type: 'image',
    });

    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain('Tool execution failed');
  });

  it('does not let an approval audit-write failure mask the tool result', async () => {
    const { client, logger, registry } = build();
    client.getApproval.mockResolvedValue({
      arguments: {
        content: '<p>Full content</p>',
        label: 'Reviewed guide',
        slug: 'reviewed-guide',
        summary: 'Verified',
      },
      id: 'apr-1',
      status: 'APPROVED',
      toolName: 'create_article_draft',
    });
    client.attachApprovalResult.mockRejectedValue(new Error('audit down'));

    const result = await callTool(registry, 'resolve_approval', {
      approvalId: 'apr-1',
      decision: 'approve',
    });

    expect(result.content[0].text).toContain('saved as a draft');
    expect(logger.error).toHaveBeenCalledWith(
      expect.stringContaining('Failed to attach result to approval'),
      expect.any(Error),
      {},
    );
  });
});

describe('Brand URL tools', () => {
  it.each(['create_brand_from_url', 'get_brand_scan_status'])(
    'proxies %s directly without an approval queue',
    async (name) => {
      const { registry, client } = build();
      await callTool(registry, name, {
        url: 'https://example.com',
        brandId: 'brand-1',
      });
      expect(client.executeAgentTool).toHaveBeenCalledWith(
        name,
        expect.objectContaining({ brandId: 'brand-1' }),
        undefined,
      );
      expect(client.createApproval).not.toHaveBeenCalled();
    },
  );
  it('lists brand creation on the admin endpoint and the scan status on the standard one', () => {
    const { registry } = build();
    const adminNames = registry.admin
      .getToolsForRole('admin')
      .map((tool) => tool.name);
    expect(adminNames.sort()).toEqual([
      'create_brand_from_url',
      'resolve_approval',
    ]);
    const standardNames = registry.standard
      .getToolsForRole('admin')
      .map((tool) => tool.name);
    expect(standardNames).toContain('get_context');
    expect(standardNames).not.toContain('create_brand_from_url');
  });

  it('does not advertise brand creation to user-tier callers', () => {
    const { registry } = build();
    const names = registry.standard
      .getToolsForRole('user')
      .map((tool) => tool.name);
    expect(names).not.toContain('create_brand_from_url');
    expect(names).toContain('get_context');
  });
});
