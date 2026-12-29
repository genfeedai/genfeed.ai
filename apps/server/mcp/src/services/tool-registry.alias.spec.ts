import {
  ALL_TOOLS,
  CLAUDE_MCP_TOOL_NAMES,
  getMcpCatalogOperations,
} from '@genfeedai/actions';
import { validateChannelTargetSettings } from '@genfeedai/contracts/api-types/contracts/channel-capabilities.contract';
import { MCP_TOOL_CAP } from '@genfeedai/mcp-kit';
import { ApiRefusal, createApi } from '@mcp/services/tool-registry.api.testing';
import { ToolRegistryService } from '@mcp/services/tool-registry.service';

const state = vi.hoisted(() => ({ deniedName: '' }));
vi.mock('@genfeedai/actions', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@genfeedai/actions')>();
  return {
    ...actual,
    getToolByName: (name: string) => {
      const tool = actual.getToolByName(name);
      return tool && name === state.deniedName
        ? { ...tool, requiredRole: 'admin' as const }
        : tool;
    },
  };
});

const CAPABILITIES = 'GET /schedules/channel-capabilities';
const VALIDATE = 'POST /schedules/channel-capabilities/validate';
const REQUEST_UPLOAD = 'POST /agent-tools/request_media_upload/execute';
const COMPLETE_UPLOAD = 'POST /agent-tools/complete_media_upload/execute';

const inputs: Record<string, Record<string, unknown>> = {
  capabilities: { includeHidden: true, includePlanned: false },
  complete: { assetId: 'asset' },
  request: {
    brandId: 'brand-1',
    contentType: 'image/png',
    filename: 'photo.png',
  },
  validate: {
    caption: 'draft',
    media: [{ id: 'asset', kind: 'video' }],
    platform: 'youtube',
    settings: { nested: [true, null] },
  },
};

/** What the API has to receive for each action, and what comes back. */
const outcomes: Record<string, { answer: object; request: object }> = {
  capabilities: {
    answer: { data: [{ platform: 'youtube' }] },
    request: { params: inputs.capabilities, route: CAPABILITIES },
  },
  complete: {
    answer: { data: { assetId: 'asset' } },
    request: { body: { parameters: inputs.complete }, route: COMPLETE_UPLOAD },
  },
  request: {
    answer: { data: { assetId: 'asset' } },
    request: { body: { parameters: inputs.request }, route: REQUEST_UPLOAD },
  },
  validate: {
    answer: { data: { validationState: 'valid' } },
    request: { body: inputs.validate, route: VALIDATE },
  },
};

// The actions whose original behaviour this spec compares; the others have
// their handlers covered where those handlers are tested.
const operations = ['check_channel', 'upload_media']
  .flatMap(getMcpCatalogOperations)
  .filter((operation) => operation.action in inputs);

type Routes = Parameters<typeof createApi>[0];

function connect(
  routes: Routes = {},
  mode: 'standard' | 'claude' = 'standard',
) {
  const uploaded = () => ({ data: { assetId: 'asset' }, success: true });
  const api = createApi({
    [CAPABILITIES]: () => ({ data: [{ platform: 'youtube' }] }),
    [COMPLETE_UPLOAD]: uploaded,
    [REQUEST_UPLOAD]: uploaded,
    [VALIDATE]: () => ({
      data: { errors: [], validationState: 'valid', warnings: [] },
    }),
    ...routes,
  });
  const registry = new ToolRegistryService(
    api.client,
    api.logger,
    'user',
    undefined,
    mode,
  );
  return {
    ...api,
    call: (name: string, args: Record<string, unknown> = {}) =>
      registry.handleToolCall({ arguments: args, name }),
    registry,
  };
}

describe('canonical MCP dispatch and immediate retirement', () => {
  beforeEach(() => {
    state.deniedName = '';
  });

  it('covers both actions of both merged tools', () => {
    expect(operations.map(({ action }) => action).sort()).toEqual(
      Object.keys(inputs).sort(),
    );
  });

  it('returns the schedule refusal for an image-only Reel through check_channel', async () => {
    const { call } = connect({
      [VALIDATE]: ({ body }) => ({
        data: validateChannelTargetSettings(
          body as Parameters<typeof validateChannelTargetSettings>[0],
        ),
      }),
    });

    await expect(
      call('check_channel', {
        action: 'validate',
        input: {
          media: [{ kind: 'image' }],
          platform: 'instagram',
          publishMode: 'scheduled',
          settings: { placement: 'reel' },
        },
      }),
    ).resolves.toMatchObject({
      structuredContent: {
        data: {
          errors: [{ message: expect.stringContaining('Add a video') }],
          valid: false,
        },
      },
    });
  });

  it.each(operations)(
    'rejects retired $executionName, names its replacement and sends nothing',
    async ({ action, canonicalName, executionName }) => {
      const { call, requests } = connect();

      const result = await call(executionName, inputs[action]);

      expect(result).toMatchObject({ isError: true });
      expect(JSON.stringify(result)).toContain(
        `${canonicalName}(action=${action})`,
      );
      expect(requests).toEqual([]);
    },
  );

  it.each(operations)(
    'sends one request for $canonicalName $action and returns its answer',
    async ({ action, canonicalName }) => {
      const { call, requests } = connect();

      const result = await call(canonicalName, {
        action,
        input: inputs[action],
      });

      expect(result).not.toMatchObject({ isError: true });
      expect(result).toMatchObject({
        structuredContent: outcomes[action].answer,
      });
      expect(requests).toMatchObject([outcomes[action].request]);
    },
  );

  it('returns a finished upload with its preview and its price, without fetching the file', async () => {
    const { call, sent } = connect({
      [COMPLETE_UPLOAD]: () => ({
        creditsUsed: 0,
        data: {
          category: 'VIDEO',
          id: 'asset',
          status: 'COMPLETED',
          url: 'https://cdn.genfeed.ai/fixture.mp4',
        },
        success: true,
      }),
    });
    const fetched: unknown[] = [];
    const fetcher = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async (url) => {
        fetched.push(url);
        throw new Error('Network forbidden in this test');
      });

    try {
      await expect(
        call('upload_media', { action: 'complete', input: inputs.complete }),
      ).resolves.toMatchObject({
        structuredContent: { artifact: { kind: 'video' }, creditsDebited: 0 },
      });
      expect(sent()).toEqual([COMPLETE_UPLOAD]);
      expect(fetched).toEqual([]);
    } finally {
      fetcher.mockRestore();
    }
  });

  it.each(operations)(
    "passes on the API's own refusal of $action",
    async ({ action, canonicalName }) => {
      const refuse = () => {
        throw new ApiRefusal(403, 'Original API denied operation');
      };
      const { call, requests } = connect({
        [CAPABILITIES]: refuse,
        [COMPLETE_UPLOAD]: refuse,
        [REQUEST_UPLOAD]: refuse,
        [VALIDATE]: refuse,
      });

      const result = await call(canonicalName, {
        action,
        input: inputs[action],
      });

      expect(result).toMatchObject({ isError: true });
      expect(JSON.stringify(result)).toContain('Original API denied operation');
      expect(requests).toMatchObject([outcomes[action].request]);
    },
  );

  it('keeps the action of the call despite another action inside the input', async () => {
    const { call, registry, requests } = connect();
    // A merged tool is listed on every selection, so `['core']` has it.
    expect(registry.getTools().map((tool) => tool.name)).toContain(
      'check_channel',
    );

    await call('check_channel', {
      action: 'capabilities',
      input: { action: 'validate' },
    });
    const input = { ...inputs.request, action: 'complete' };
    await call('upload_media', { action: 'request', input });

    expect(requests).toMatchObject([
      { route: CAPABILITIES },
      { body: { parameters: input }, route: REQUEST_UPLOAD },
    ]);
  });

  it.each([
    ['capabilities', { includeHidden: true, platform: 'youtube' }],
    ['validate', {}],
    ['validate', { media: {}, platform: 'youtube' }],
    ['validate', { platform: 'youtube', settings: [] }],
  ])('refuses %s with %j before it reaches the API', async (action, input) => {
    const { call, requests } = connect();

    await expect(
      call('check_channel', { action, input }),
    ).resolves.toMatchObject({ isError: true });

    expect(requests).toEqual([]);
  });

  it.each([
    [{ action: 'request' }],
    [{ action: 'complete', input: null }],
    [{ action: 'request', extra: true, input: [] }],
    [{ action: 'unknown', input: {} }],
  ])(
    'refuses the malformed call %j before it reaches the API',
    async (args) => {
      const { call, requests } = connect();

      await expect(call('upload_media', args)).resolves.toMatchObject({
        isError: true,
      });

      expect(requests).toEqual([]);
    },
  );

  it.each([
    [
      { action: 'posts', brandId: 'brand-1', input: {} },
      'get_content accepts only action and input, not brandId. Put the fields of the action inside input',
    ],
    [
      { action: 'post', input: {} },
      '"post" is not an action of get_content. Use one of: posts, release, articles, article_preview, newsletters, clip_projects, clip_project, highlights, clip_context, editor_projects, editor_project.',
    ],
  ])('tells the agent how to repair %j', async (args, guidance) => {
    const { call } = connect();

    await expect(call('get_content', args)).resolves.toMatchObject({
      content: [{ text: expect.stringContaining(guidance) }],
      isError: true,
      structuredContent: { code: 'validation_failed' },
    });
  });

  it.each(['upload_media', 'request_media_upload', 'complete_media_upload'])(
    'gives the Claude connector no upload through %s, and no hint of one',
    async (name) => {
      const { call, requests } = connect({}, 'claude');

      const result = await call(name, {
        action: 'request',
        input: inputs.request,
      });

      expect(result).toMatchObject({ isError: true });
      expect(JSON.stringify(result)).not.toContain('upload_media(action=');
      expect(requests).toEqual([]);
    },
  );

  it.each(
    operations.flatMap((operation) =>
      [operation.canonicalName, operation.executionName].map((deniedName) => ({
        ...operation,
        deniedName,
      })),
    ),
  )(
    'refuses $action to a member who may not use $deniedName, without naming the tool',
    async ({ action, canonicalName, deniedName, executionName }) => {
      state.deniedName = deniedName;
      const { call, requests } = connect();

      const results = [
        await call(canonicalName, { action, input: inputs[action] }),
        await call(executionName, inputs[action]),
      ];

      for (const result of results) {
        expect(result).toMatchObject({ isError: true });
        expect(JSON.stringify(result)).not.toContain(
          `${canonicalName}(action=${action})`,
        );
      }
      expect(requests).toEqual([]);
    },
  );

  it('boots with every raw definition covered', () => {
    expect(
      ALL_TOOLS.filter((tool) => tool.surfaces.mcp).length,
    ).toBeGreaterThan(0);
    expect(() => ToolRegistryService.validateDispatchCoverage()).not.toThrow();
  });

  it('lists only Claude tools on the Claude connector, within its cap', () => {
    const tools = connect({}, 'claude').registry.getAllTools();

    expect(tools.length).toBeGreaterThan(0);
    expect(tools.length).toBeLessThanOrEqual(MCP_TOOL_CAP);
    expect(
      tools
        .map((tool) => tool.name)
        .filter((name) => !CLAUDE_MCP_TOOL_NAMES.has(name)),
    ).toEqual([]);
  });

  it.each([
    ['get_scheduler_capabilities', 'capabilities'],
    ['validate_scheduler_target', 'validate'],
  ])('rejects retired %s on the Claude connector too', async (name, action) => {
    const { call, requests } = connect({}, 'claude');

    const result = await call(name, inputs[action]);

    expect(result).toMatchObject({ isError: true });
    expect(JSON.stringify(result)).toContain(`check_channel(action=${action})`);
    expect(requests).toEqual([]);
  });
});
