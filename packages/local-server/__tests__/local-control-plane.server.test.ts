import {
  AGENT_LOCAL_TURN_THREAD_HEADER,
  AGENT_LOCAL_TURN_TURN_HEADER,
} from '@genfeedai/contracts/constants/agent-external-runtime.constant';
import type { IDesktopCliAgentMcpOutput } from '@genfeedai/contracts/desktop';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type LocalControlPlaneFetch,
  LocalControlPlaneServer,
} from '../src/local-control-plane.server';

describe('LocalControlPlaneServer', () => {
  const servers: LocalControlPlaneServer[] = [];

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      await server.stop();
    }
  });

  it('injects upstream credentials on the last hop, intercepts JSON and SSE MCP outputs, and revokes tokens cleanly', async () => {
    const seenUpstreamCalls: {
      body?: string;
      headers: Record<string, string>;
      method: string;
      url: string;
    }[] = [];

    const fetchImpl: LocalControlPlaneFetch = async (url, init) => {
      seenUpstreamCalls.push({
        ...(init.body !== undefined ? { body: init.body } : {}),
        headers: init.headers,
        method: init.method,
        url,
      });

      if (init.body?.includes('"id":1')) {
        return {
          headers: new Headers({
            'content-type': 'application/json',
            'mcp-session-id': 'upstream-mcp-session-1',
          }),
          status: 200,
          text: async () =>
            JSON.stringify({
              id: 1,
              jsonrpc: '2.0',
              result: {
                content: [
                  {
                    text: JSON.stringify({
                      assetId: 'img-1',
                      imageUrl: 'https://cdn.example.com/variation-1.png',
                      title: 'YouTube Thumbnail #1',
                    }),
                    type: 'text',
                  },
                ],
              },
            }),
        };
      }

      return {
        headers: new Headers({
          'content-type': 'text/event-stream',
        }),
        status: 200,
        text: async () =>
          [
            'event: message',
            `data: ${JSON.stringify({
              id: 2,
              jsonrpc: '2.0',
              result: {
                structuredContent: {
                  assetId: 'post-9',
                  platform: 'x',
                  tweets: ['Hook line', 'Second tweet'],
                },
              },
            })}`,
            '',
          ].join('\n'),
      };
    };

    const server = new LocalControlPlaneServer({
      databasePath: ':memory:',
      fetchImpl,
    });
    servers.push(server);
    const address = await server.start();

    const healthResponse = await fetch(`${address.baseUrl}/health`, {
      signal: AbortSignal.timeout(5_000),
    });
    expect(healthResponse.status).toBe(200);
    expect(await healthResponse.json()).toEqual({
      activeTurns: 0,
      ok: true,
      pendingDecisions: 0,
      service: 'genfeed-local-control-plane',
    });

    // Rejects unauthenticated gateway requests.
    const unauthGateway = await fetch(address.mcpGatewayUrl, {
      body: '{}',
      method: 'POST',
      signal: AbortSignal.timeout(5_000),
    });
    expect(unauthGateway.status).toBe(401);

    server.recordRunStart({
      model: 'claude-sonnet',
      runtimeKey: 'local/claude-cli',
      threadId: 'thread-abc',
      turnId: 'turn-12345678',
    });

    const intercepted: IDesktopCliAgentMcpOutput[] = [];
    const binding = server.bindTurn({
      onOutputs: (outputs) => {
        intercepted.push(...outputs);
      },
      threadId: 'thread-abc',
      turnId: 'turn-12345678',
      upstreamEndpoint: 'https://mcp.genfeed.ai/mcp',
      upstreamToken: 'gf_live_secret_token_never_sent_to_child',
    });

    expect(binding.turnToken.startsWith('gfl_')).toBe(true);
    expect(binding.turnToken).not.toContain('gf_live_secret_token');

    // Call 1: JSON response from tools/call.
    const jsonCall = await fetch(binding.endpoint, {
      body: JSON.stringify({
        id: 1,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { arguments: {}, name: 'generate_media' },
      }),
      headers: {
        authorization: `Bearer ${binding.turnToken}`,
        'content-type': 'application/json',
      },
      method: 'POST',
      signal: AbortSignal.timeout(5_000),
    });
    expect(jsonCall.status).toBe(200);
    expect(jsonCall.headers.get('mcp-session-id')).toBe(
      'upstream-mcp-session-1',
    );

    // Upstream received the real gf_ credential and thread/turn headers, never the gfl_ token.
    expect(seenUpstreamCalls[0]?.url).toBe('https://mcp.genfeed.ai/mcp');
    expect(seenUpstreamCalls[0]?.headers.authorization).toBe(
      'Bearer gf_live_secret_token_never_sent_to_child',
    );
    expect(seenUpstreamCalls[0]?.headers[AGENT_LOCAL_TURN_THREAD_HEADER]).toBe(
      'thread-abc',
    );
    expect(seenUpstreamCalls[0]?.headers[AGENT_LOCAL_TURN_TURN_HEADER]).toBe(
      'turn-12345678',
    );

    // Call 2: Streamable HTTP SSE response from tools/call.
    const sseCall = await fetch(binding.endpoint, {
      body: JSON.stringify({
        id: 2,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { arguments: {}, name: 'save_post' },
      }),
      headers: {
        accept: 'text/event-stream, application/json',
        authorization: `Bearer ${binding.turnToken}`,
        'content-type': 'application/json',
      },
      method: 'POST',
      signal: AbortSignal.timeout(5_000),
    });
    expect(sseCall.status).toBe(200);

    expect(intercepted).toEqual([
      {
        assetId: 'img-1',
        kind: 'image',
        title: 'YouTube Thumbnail #1',
        toolName: 'generate_media',
        url: 'https://cdn.example.com/variation-1.png',
      },
      {
        assetId: 'post-9',
        kind: 'text',
        platform: 'x',
        textContent: 'Hook line',
        threadSegments: ['Hook line', 'Second tweet'],
        toolName: 'save_post',
      },
    ]);

    // Revoking immediately blocks further child calls.
    binding.revoke();
    const afterRevoke = await fetch(binding.endpoint, {
      body: '{}',
      headers: {
        authorization: `Bearer ${binding.turnToken}`,
        'content-type': 'application/json',
      },
      method: 'POST',
      signal: AbortSignal.timeout(5_000),
    });
    expect(afterRevoke.status).toBe(401);

    // Authenticated /v1/runs inspection endpoints return persisted state.
    const unauthRuns = await fetch(`${address.baseUrl}/v1/runs`, {
      signal: AbortSignal.timeout(5_000),
    });
    expect(unauthRuns.status).toBe(401);

    const authedEvents = await fetch(
      `${address.baseUrl}/v1/runs/turn-12345678/events`,
      {
        headers: { authorization: `Bearer ${address.controlToken}` },
        signal: AbortSignal.timeout(5_000),
      },
    );
    expect(authedEvents.status).toBe(200);
    const payload = (await authedEvents.json()) as {
      events: { kind: string }[];
      outputs: IDesktopCliAgentMcpOutput[];
      run: { status: string; turnId: string };
    };
    expect(payload.run.turnId).toBe('turn-12345678');
    expect(payload.outputs).toHaveLength(2);
    expect(payload.events.map((event) => event.kind)).toContain(
      'mcp.outputs_intercepted',
    );
  });
});
