import { afterEach, describe, expect, it } from 'bun:test';
import type {
  IDesktopEnvironment,
  IDesktopSession,
} from '@genfeedai/contracts/desktop';
import { DesktopCloudService } from './cloud.service';

const environment: IDesktopEnvironment = {
  apiEndpoint: 'https://api.genfeed.ai/v1',
  appEndpoint: 'https://app.genfeed.ai',
  appName: 'desktop',
  appPort: 3230,
  authEndpoint: 'https://app.genfeed.ai/oauth/cli',
  cdnUrl: 'https://cdn.genfeed.ai',
  mcpEndpoint: 'https://mcp.genfeed.ai/mcp',
  serverId: 'cloud',
  serverKind: 'cloud',
  wsEndpoint: 'https://notifications.genfeed.ai',
};

const session: IDesktopSession = {
  issuedAt: '2026-04-01T09:00:00.000Z',
  token: 'gf_desktop_key',
  userEmail: 'desktop@example.com',
  userId: 'user-1',
  userName: 'Desktop User',
};

describe('DesktopCloudService', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('reads who wrote each saved message, and skips the ones without text', async () => {
    globalThis.fetch = (async () =>
      Response.json({
        data: [
          { attributes: { content: 'Hi', role: 'user' }, id: '1' },
          { attributes: { content: '  ', role: 'assistant' }, id: '2' },
          { attributes: { content: 'Rules', role: 'system' }, id: '3' },
          {
            attributes: {
              content: 'Hello',
              metadata: {
                externalRuntime: {
                  runtimeKey: 'local/codex-cli',
                  sessionId: 'sess-1',
                },
              },
              role: 'assistant',
            },
            id: '4',
          },
        ],
      })) as unknown as typeof fetch;
    const service = new DesktopCloudService(environment, () => session);

    expect(await service.getAgentThreadMessages('thread-1')).toEqual([
      { content: 'Hi', role: 'user', sessionId: null },
      { content: 'Hello', role: 'assistant', sessionId: 'sess-1' },
    ]);
  });

  it('never falls back to running without a hold on a hidden thread', async () => {
    globalThis.fetch = (async () =>
      Response.json({}, { status: 404 })) as unknown as typeof fetch;
    await expect(
      new DesktopCloudService(environment, () => session).startLocalTurn(
        'thread',
        {
          deviceName: 'Mac',
          installKey: 'install',
          turnId: 'turn',
        },
      ),
    ).rejects.toMatchObject({ status: 404 });
  });

  it('keeps the reason the API gave for a refusal', async () => {
    globalThis.fetch = (async () =>
      Response.json(
        { errors: [{ code: 'agent_thread_on_other_computer' }] },
        { status: 409 },
      )) as unknown as typeof fetch;
    const service = new DesktopCloudService(environment, () => session);

    await expect(
      service.startLocalTurn('thread-1', {
        deviceName: 'Mac',
        installKey: 'install-1',
        turnId: 'turn-1',
      }),
    ).rejects.toMatchObject({
      code: 'agent_thread_on_other_computer',
      status: 409,
    });
  });

  const appendTurn = async (statuses: number[]) => {
    const bodies: unknown[] = [];
    globalThis.fetch = (async (
      _input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> => {
      bodies.push(init?.body);
      const status = statuses[bodies.length - 1] ?? 200;
      if (status === 0) throw new TypeError('fetch failed');
      return new Response(
        JSON.stringify({ data: { attributes: {}, id: 'thread-1' } }),
        { status },
      );
    }) as typeof fetch;
    const service = new DesktopCloudService(environment, () => session);
    const isSaved = await service
      .appendExternalAgentTurn('thread-1', {
        assistantMessage: 'Hello',
        runtimeKey: 'local/claude-cli',
        turnId: 'turn-1',
        userMessage: 'Hi',
      })
      .then(
        () => true,
        () => false,
      );
    return { bodies, isSaved };
  };

  it.each([[0], [503]])(
    'sends the same turn once more after a lost response (%i)',
    async (status) => {
      const { bodies, isSaved } = await appendTurn([status, 200]);
      expect(isSaved).toBe(true);
      expect(bodies).toHaveLength(2);
      expect(bodies[1]).toBe(bodies[0]);
    },
  );

  it('does not repeat a turn the API refused', async () => {
    const { bodies, isSaved } = await appendTurn([400]);
    expect(isSaved).toBe(false);
    expect(bodies).toHaveLength(1);
  });

  it('lists projects with the desktop bearer token and maps the response', async () => {
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      expect(String(input)).toBe('https://api.genfeed.ai/v1/editor-projects');
      expect(init?.headers).toMatchObject({
        Authorization: 'Bearer gf_desktop_key',
        'Content-Type': 'application/json',
      });

      return new Response(
        JSON.stringify({
          data: [
            {
              attributes: {
                name: 'Desktop Launch',
                status: 'active',
              },
              id: 'project-1',
            },
          ],
        }),
        {
          headers: { 'content-type': 'application/json' },
          status: 200,
        },
      );
    }) as typeof fetch;

    const service = new DesktopCloudService(environment, () => session);

    await expect(service.listProjects()).resolves.toEqual({
      data: [
        {
          id: 'project-1',
          name: 'Desktop Launch',
          status: 'active',
        },
      ],
      status: 'success',
    });
  });

  it('publishes an existing draft through the dedicated publish endpoint', async () => {
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      expect(String(input)).toBe(
        'https://api.genfeed.ai/v1/posts/draft-9/publish',
      );
      expect(init?.method).toBe('POST');
      expect(init?.body).toBe(
        JSON.stringify({
          content: 'Ship the desktop release today.',
          platform: 'twitter',
        }),
      );

      return new Response(
        JSON.stringify({
          data: {
            id: 'published-1',
          },
        }),
        {
          headers: { 'content-type': 'application/json' },
          status: 200,
        },
      );
    }) as typeof fetch;

    const service = new DesktopCloudService(environment, () => session);
    const result = await service.publishPost({
      content: 'Ship the desktop release today.',
      draftId: 'draft-9',
      platform: 'twitter',
    });

    expect(result).toEqual({
      data: {
        platform: 'twitter',
        postId: 'published-1',
        publishedAt: expect.any(String),
        status: 'published',
      },
      status: 'success',
    });
  });

  it('generates desktop content through the receipt-backed draft route under one brand', async () => {
    const requests: Array<{ body: Record<string, unknown>; url: string }> = [];
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      expect(init?.method).toBe('POST');
      expect(init?.headers).toMatchObject({
        Authorization: 'Bearer gf_desktop_key',
      });
      requests.push({
        body: JSON.parse(String(init?.body)) as Record<string, unknown>,
        url: String(input),
      });

      return new Response(
        JSON.stringify({
          brandedReceipt: { id: 'receipt-1', state: 'needs_review' },
          description: 'Launch faster with Genfeed Desktop.',
          postId: 'post-1',
        }),
        {
          headers: { 'content-type': 'application/json' },
          status: 200,
        },
      );
    }) as typeof fetch;

    const service = new DesktopCloudService(environment, () => session);
    const result = await service.generateContent({
      brandId: 'brand-1',
      platform: 'twitter',
      prompt: 'Launch Genfeed Desktop',
      publishIntent: 'review',
      type: 'hook',
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]?.url).toBe(
      'https://api.genfeed.ai/v1/posts/draft-generations',
    );
    expect(requests[0]?.body).toMatchObject({
      brandId: 'brand-1',
      platform: 'twitter',
      prompt: 'Launch Genfeed Desktop',
    });
    expect(requests[0]?.body.requestKey).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    expect(result).toEqual({
      data: {
        content: 'Launch faster with Genfeed Desktop.',
        hooks: ['Launch faster with Genfeed Desktop.'],
        id: 'post-1',
        platform: 'twitter',
        type: 'hook',
      },
      status: 'success',
    });
  });

  it('uses a fresh request key for every generation so a retry never replays another draft', async () => {
    const keys: string[] = [];
    globalThis.fetch = (async (
      _input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      keys.push(
        String(
          (JSON.parse(String(init?.body)) as { requestKey: string }).requestKey,
        ),
      );
      return new Response(JSON.stringify({ description: 'Draft.' }), {
        headers: { 'content-type': 'application/json' },
        status: 200,
      });
    }) as typeof fetch;

    const service = new DesktopCloudService(environment, () => session);
    await service.generateHooks('topic', 'brand-1');
    await service.generateHooks('topic', 'brand-1');

    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('keeps the draft id the caller supplied for generated content', async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ description: 'Draft.', postId: 'post-9' }),
        {
          headers: { 'content-type': 'application/json' },
          status: 200,
        },
      )) as typeof fetch;

    const service = new DesktopCloudService(environment, () => session);
    const result = await service.generateContent({
      brandId: 'brand-1',
      platform: 'twitter',
      prompt: 'topic',
      publishIntent: 'review',
      sourceDraftId: 'local-draft-1',
      type: 'post',
    });

    expect(result.data.id).toBe('local-draft-1');
  });

  it('generates a hook through the draft route and returns it as the only hook', async () => {
    let body: Record<string, unknown> = {};
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      expect(String(input)).toBe(
        'https://api.genfeed.ai/v1/posts/draft-generations',
      );
      body = JSON.parse(String(init?.body)) as Record<string, unknown>;
      return new Response(JSON.stringify({ description: 'A sharp hook.' }), {
        headers: { 'content-type': 'application/json' },
        status: 200,
      });
    }) as typeof fetch;

    const service = new DesktopCloudService(environment, () => session);
    const result = await service.generateHooks('desktop launch', 'brand-1');

    expect(result).toEqual({ data: ['A sharp hook.'], status: 'success' });
    expect(body).toMatchObject({ brandId: 'brand-1', platform: 'twitter' });
    expect(String(body.prompt)).toContain('desktop launch');
  });

  it('refuses cloud generation without a brand before any request is made', async () => {
    let calls = 0;
    globalThis.fetch = (async () => {
      calls += 1;
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const service = new DesktopCloudService(environment, () => session);

    await expect(service.generateHooks('topic')).rejects.toThrow(
      'Link a Genfeed brand',
    );
    await expect(
      service.generateContent({
        platform: 'twitter',
        prompt: 'topic',
        publishIntent: 'review',
        type: 'post',
      }),
    ).rejects.toThrow('Link a Genfeed brand');
    expect(calls).toBe(0);
  });

  it('fails when the server answers without generated text', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ description: '' }), {
        headers: { 'content-type': 'application/json' },
        status: 200,
      })) as typeof fetch;

    const service = new DesktopCloudService(environment, () => session);

    await expect(service.generateHooks('topic', 'brand-1')).rejects.toThrow(
      'no generated content',
    );
  });

  it('maps agent run output and queued manual run responses', async () => {
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      expect(init?.headers).toMatchObject({
        Authorization: 'Bearer gf_desktop_key',
      });

      if (String(input).endsWith('/agent-strategies')) {
        return new Response(
          JSON.stringify({
            data: [
              {
                attributes: {
                  isActive: true,
                  label: 'Trend Scout',
                  platforms: ['linkedin'],
                  runHistory: [
                    {
                      completedAt: '2026-06-11T06:02:00.000Z',
                      contentGenerated: 3,
                      creditsUsed: 12,
                      id: 'run-1',
                      startedAt: '2026-06-11T06:00:00.000Z',
                      status: 'completed',
                      summary:
                        'Generated three LinkedIn hooks for the launch angle.',
                      threadId: 'thread-1',
                    },
                  ],
                },
                id: 'agent-1',
              },
            ],
          }),
          {
            headers: { 'content-type': 'application/json' },
            status: 200,
          },
        );
      }

      expect(String(input)).toBe(
        'https://api.genfeed.ai/v1/agent-strategies/agent-1/run-now',
      );
      expect(init?.method).toBe('POST');
      return new Response(
        JSON.stringify({
          message: 'Agent run queued. It will execute shortly.',
        }),
        {
          headers: { 'content-type': 'application/json' },
          status: 200,
        },
      );
    }) as typeof fetch;

    const service = new DesktopCloudService(environment, () => session);

    await expect(service.listAgents()).resolves.toEqual({
      data: [
        {
          id: 'agent-1',
          isActive: true,
          lastRunAt: '2026-06-11T06:02:00.000Z',
          latestRun: {
            completedAt: '2026-06-11T06:02:00.000Z',
            contentGenerated: 3,
            creditsUsed: 12,
            id: 'run-1',
            outputSummary:
              'Generated three LinkedIn hooks for the launch angle.',
            startedAt: '2026-06-11T06:00:00.000Z',
            status: 'completed',
            threadId: 'thread-1',
          },
          name: 'Trend Scout',
          platforms: ['linkedin'],
          recentRuns: [
            {
              completedAt: '2026-06-11T06:02:00.000Z',
              contentGenerated: 3,
              creditsUsed: 12,
              id: 'run-1',
              outputSummary:
                'Generated three LinkedIn hooks for the launch angle.',
              startedAt: '2026-06-11T06:00:00.000Z',
              status: 'completed',
              threadId: 'thread-1',
            },
          ],
          status: 'active',
        },
      ],
      status: 'success',
    });

    await expect(service.runAgent('agent-1')).resolves.toEqual({
      data: {
        message: 'Agent run queued. It will execute shortly.',
        runId: '',
        status: 'pending',
      },
      status: 'success',
    });
  });

  it('rejects cloud calls without a session', async () => {
    const service = new DesktopCloudService(environment, () => null);

    await expect(service.listProjects()).rejects.toThrow(
      'Desktop session is required',
    );
  });

  it('attaches a timeout AbortSignal to cloud API requests', async () => {
    let receivedSignal: AbortSignal | null | undefined;
    globalThis.fetch = (async (
      _input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      receivedSignal = init?.signal;
      return new Response(JSON.stringify({ data: [] }), {
        headers: { 'content-type': 'application/json' },
        status: 200,
      });
    }) as typeof fetch;

    const service = new DesktopCloudService(environment, () => session);
    await service.listProjects();

    expect(receivedSignal).toBeInstanceOf(AbortSignal);
  });
});

describe('DesktopCloudService agent threads', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('reads the cards the server kept for a local turn', async () => {
    const urls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      urls.push(String(input));
      return new Response(
        JSON.stringify({
          uiActions: [{ id: 'card-1', type: 'ingredient_card' }],
        }),
        { headers: { 'content-type': 'application/json' }, status: 200 },
      );
    }) as typeof fetch;

    const service = new DesktopCloudService(environment, () => session);

    expect(await service.getLocalTurnCards('thread-1', 'turn-1')).toEqual([
      { id: 'card-1', type: 'ingredient_card' },
    ]);
    expect(urls).toEqual([
      'https://api.genfeed.ai/v1/agent-tools/local-turns/thread-1/turn-1/cards',
    ]);
  });

  it('reads no cards when the answer has none', async () => {
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({}), {
        headers: { 'content-type': 'application/json' },
        status: 200,
      })) as typeof fetch;

    const service = new DesktopCloudService(environment, () => session);

    expect(await service.getLocalTurnCards('thread-1', 'turn-1')).toEqual([]);
  });

  it('branches through the selected API with the chosen turn and title', async () => {
    const service = new DesktopCloudService(environment, () => session);
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      expect(String(input)).toBe(
        'https://api.genfeed.ai/v1/agent/threads/parent/branches',
      );
      expect(init?.method).toBe('POST');
      expect(JSON.parse(String(init?.body))).toEqual({
        sourceTurnId: 'turn-1',
        title: 'Option B',
      });
      return Response.json({ data: { id: 'child' } });
    }) as typeof fetch;
    expect(
      await service.branchAgentThread({
        parentThreadId: 'parent',
        sourceTurnId: 'turn-1',
        title: 'Option B',
      }),
    ).toBe('child');
  });

  it('names the organization of a new thread only when it is given one', async () => {
    const organizations: Array<string | null> = [];
    globalThis.fetch = (async (
      _input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      organizations.push(
        new Headers(init?.headers).get('x-genfeed-organization'),
      );
      return new Response(
        JSON.stringify({
          data: {
            attributes: { runtimeKey: 'local/claude-cli' },
            id: 'thread-1',
          },
        }),
        { headers: { 'content-type': 'application/json' }, status: 200 },
      );
    }) as typeof fetch;
    const service = new DesktopCloudService(environment, () => session);
    const input = {
      brandId: null,
      runtimeKey: 'local/claude-cli',
      source: 'desktop-cli',
      title: 'Hooks',
    } as const;

    await service.createAgentThread(input);
    await service.createAgentThread({
      ...input,
      organizationId: 'org-of-parent',
    });

    expect(organizations).toEqual([null, 'org-of-parent']);
  });

  it('creates CLI runtime threads and appends external turns', async () => {
    const requests: Array<{ body?: unknown; method?: string; url: string }> =
      [];
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      requests.push({
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
        method: init?.method,
        url: String(input),
      });

      return new Response(
        JSON.stringify({
          data: {
            attributes: {
              brandId: 'brand-1',
              externalRuntime: {
                runtimeKey: 'local/claude-cli',
                sessionId: 'sess-1',
                updatedAt: '2026-09-25T00:00:00.000Z',
              },
              organizationId: 'org-1',
              runtimeKey: 'local/claude-cli',
            },
            id: 'thread-1',
          },
        }),
        { headers: { 'content-type': 'application/json' }, status: 200 },
      );
    }) as typeof fetch;

    const service = new DesktopCloudService(environment, () => session);
    const created = await service.createAgentThread({
      brandId: 'brand-1',
      modelChoices: { image: { choiceId: 'hd', modelKey: '' } },
      runtimeKey: 'local/claude-cli',
      source: 'desktop-cli',
      title: 'Launch post',
    });
    await service.appendExternalAgentTurn('thread-1', {
      assistantMessage: 'Done',
      runtimeKey: 'local/claude-cli',
      sessionId: 'sess-1',
      userMessage: 'Hi',
    });

    expect(created).toEqual({
      brandId: 'brand-1',
      externalRuntime: {
        runtimeKey: 'local/claude-cli',
        sessionId: 'sess-1',
        updatedAt: '2026-09-25T00:00:00.000Z',
      },
      id: 'thread-1',
      organizationId: 'org-1',
      runtimeKey: 'local/claude-cli',
    });
    expect(requests).toEqual([
      {
        body: {
          brandId: 'brand-1',
          modelChoices: { image: { choiceId: 'hd', modelKey: '' } },
          runtimeKey: 'local/claude-cli',
          source: 'desktop-cli',
          title: 'Launch post',
        },
        method: 'POST',
        url: 'https://api.genfeed.ai/v1/agent/threads',
      },
      {
        body: {
          assistantMessage: 'Done',
          runtimeKey: 'local/claude-cli',
          sessionId: 'sess-1',
          userMessage: 'Hi',
        },
        method: 'POST',
        url: 'https://api.genfeed.ai/v1/agent/threads/thread-1/external-turns',
      },
    ]);
  });
});
