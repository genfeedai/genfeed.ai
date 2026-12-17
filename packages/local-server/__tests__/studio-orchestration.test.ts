import { WORKFLOW_CATALOG_DATA } from '@genfeedai/contracts/constants/workflow-catalog.generated';
import { afterEach, describe, expect, it } from 'vitest';
import { CONTENT_SPECIALIST_ROSTER } from '../src/content-specialist-roster';
import { LocalControlPlaneServer } from '../src/local-control-plane.server';
import { resolveProviderFeatures } from '../src/provider-capabilities';

describe('LocalControlPlaneServer Phases 2-4 (Capabilities, Studio MCP, Decisions, Streams, Remote Auth)', () => {
  const servers: LocalControlPlaneServer[] = [];

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      await server.stop();
    }
  });

  it('resolves honest provider capabilities without provider-name UI branching', () => {
    const claudeMac = resolveProviderFeatures({
      platform: 'darwin',
      runtimeKey: 'local/claude-cli',
      transport: 'cli-stream',
    });
    expect(claudeMac).toEqual({
      supportsApprovalPassthrough: false,
      supportsFork: true,
      supportsModelSwitch: true,
      supportsPersistentSession: false,
      supportsWorkspaceFolder: true,
    });

    const codexMac = resolveProviderFeatures({
      platform: 'darwin',
      runtimeKey: 'local/codex-cli',
      transport: 'cli-stream',
    });
    expect(codexMac.supportsWorkspaceFolder).toBe(false);

    const antigravityAcp = resolveProviderFeatures({
      platform: 'darwin',
      runtimeKey: 'local/antigravity-cli',
      transport: 'acp',
    });
    expect(antigravityAcp).toEqual({
      supportsApprovalPassthrough: true,
      supportsFork: true,
      supportsModelSwitch: true,
      supportsPersistentSession: true,
      supportsWorkspaceFolder: false,
    });
  });

  it('plans mid-thread provider switches, persists thread forks, runs /mcp/studio delegation & decisions, and enforces remote scopes', async () => {
    const server = new LocalControlPlaneServer({
      databasePath: ':memory:',
      createBranch: async ({ parentThreadId, sourceTurnId }) => {
        expect([parentThreadId, sourceTurnId]).toEqual([
          'thread-main',
          'turn-001',
        ]);
        return 'cloud-child';
      },
    });
    servers.push(server);
    const address = await server.start();

    // 1. Mid-thread provider switch planning.
    server.recordRunStart({
      model: 'gpt-6.1',
      runtimeKey: 'local/codex-cli',
      sessionId: 'codex-sess-1',
      specialistRole: 'orchestrator',
      threadId: 'thread-main',
      turnId: 'turn-001',
    });
    server.recordRunFinish({
      sessionId: 'codex-sess-1',
      status: 'completed',
      turnId: 'turn-001',
    });

    const sameRuntimePlan = server.planThreadProviderSwitch({
      targetModel: 'gpt-6.1',
      targetRuntimeKey: 'local/codex-cli',
      threadId: 'thread-main',
    });
    expect(sameRuntimePlan.strategy).toBe('reuse-session');
    expect(sameRuntimePlan.resumeSessionId).toBe('codex-sess-1');

    const switchPlan = server.planThreadProviderSwitch({
      targetModel: 'gemini-4-neon',
      targetRuntimeKey: 'local/antigravity-cli',
      threadId: 'thread-main',
    });
    expect(switchPlan.strategy).toBe('handoff-context');
    expect(switchPlan.resumeSessionId).toBeNull();
    expect(switchPlan.handoffPrompt).toContain('thread-main');
    expect(switchPlan.handoffPrompt).toContain('local/codex-cli');

    // 2. Thread forking for parallel creative variations.
    const forkResponse = await fetch(
      `${address.baseUrl}/v1/threads/thread-main/fork`,
      {
        body: JSON.stringify({
          sourceTurnId: 'turn-001',
          title: 'Thumbnail Direction B',
        }),
        headers: {
          authorization: `Bearer ${address.controlToken}`,
          'content-type': 'application/json',
        },
        method: 'POST',
        signal: AbortSignal.timeout(5_000),
      },
    );
    expect(forkResponse.status).toBe(201);
    const { fork } = (await forkResponse.json()) as {
      fork: { childThreadId: string; parentThreadId: string; title: string };
    };
    expect(fork.childThreadId).toBe('cloud-child');
    expect(fork.parentThreadId).toBe('thread-main');
    expect(fork.title).toBe('Thumbnail Direction B');

    // 3. Thread-scoped /mcp/studio tools (delegation + creative decision inbox).
    const binding = server.bindTurn({
      brandId: 'brand-123',
      threadId: 'thread-main',
      turnId: 'turn-002',
      upstreamEndpoint: 'https://mcp.genfeed.ai/mcp',
      upstreamToken: 'gf_secret_upstream',
      workspaceFolder: '/tmp/genfeed-episode-project',
    });

    const toolsListRes = await fetch(address.studioMcpUrl, {
      body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'tools/list' }),
      headers: {
        authorization: `Bearer ${binding.turnToken}`,
        'content-type': 'application/json',
      },
      method: 'POST',
      signal: AbortSignal.timeout(5_000),
    });
    expect(toolsListRes.status).toBe(200);
    const toolsListPayload = (await toolsListRes.json()) as {
      result: { tools: { name: string }[] };
    };
    expect(toolsListPayload.result.tools.map((tool) => tool.name)).toEqual([
      'studio_list_specialists',
      'delegate_content_task',
      'content_task_status',
      'content_task_cancel',
      'studio_request_decision',
      'studio_decision_status',
    ]);

    const delegateRes = await fetch(address.studioMcpUrl, {
      body: JSON.stringify({
        id: 2,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: {
          arguments: {
            brief:
              'Generate 3 YouTube thumbnail variations for the launch episode.',
            role: 'visual_thumbnail',
            title: 'Launch Episode Thumbnails',
          },
          name: 'delegate_content_task',
        },
      }),
      headers: {
        authorization: `Bearer ${binding.turnToken}`,
        'content-type': 'application/json',
      },
      method: 'POST',
      signal: AbortSignal.timeout(5_000),
    });
    expect(delegateRes.status).toBe(200);
    const delegatePayload = (await delegateRes.json()) as {
      result: {
        structuredContent: {
          delegation: {
            brandId: string | null;
            role: string;
            taskId: string;
            workflowSlug: string;
            workspaceFolder: string | null;
          };
        };
      };
    };
    expect(delegatePayload.result.structuredContent.delegation.role).toBe(
      'visual_thumbnail',
    );
    expect(
      delegatePayload.result.structuredContent.delegation.workflowSlug,
    ).toBe('youtube-thumbnail-variations');
    expect(delegatePayload.result.structuredContent.delegation.brandId).toBe(
      'brand-123',
    );
    expect(
      delegatePayload.result.structuredContent.delegation.workspaceFolder,
    ).toBe('/tmp/genfeed-episode-project');

    const catalogKeys = new Set(
      WORKFLOW_CATALOG_DATA.map((entry) => entry.key),
    );
    for (const specialist of CONTENT_SPECIALIST_ROSTER) {
      if (specialist.defaultWorkflowSlug !== null) {
        expect(catalogKeys.has(specialist.defaultWorkflowSlug)).toBe(true);
      }
    }

    const decisionRes = await fetch(address.studioMcpUrl, {
      body: JSON.stringify({
        id: 3,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: {
          arguments: {
            description:
              'Pick one thumbnail variation before uploading to YouTube.',
            kind: 'variation_pick',
            options: [
              {
                id: 'v1',
                label: 'Variation 1 — High Contrast',
                previewUrl: 'https://cdn.example.com/v1.png',
              },
              {
                id: 'v2',
                label: 'Variation 2 — Minimal Studio',
                previewUrl: 'https://cdn.example.com/v2.png',
              },
              {
                id: 'redo',
                label: 'Regenerate',
                requireReason: true,
              },
            ],
            title: 'Pick YouTube Thumbnail Winner',
          },
          name: 'studio_request_decision',
        },
      }),
      headers: {
        authorization: `Bearer ${binding.turnToken}`,
        'content-type': 'application/json',
      },
      method: 'POST',
      signal: AbortSignal.timeout(5_000),
    });
    expect(decisionRes.status).toBe(200);
    const decisionPayload = (await decisionRes.json()) as {
      result: { structuredContent: { decision: { decisionId: string } } };
    };
    const decisionId =
      decisionPayload.result.structuredContent.decision.decisionId;

    // 4. Built-in mobile Remote Companion page is served with strict headers.
    const companionRes = await fetch(`${address.baseUrl}/companion`, {
      signal: AbortSignal.timeout(5_000),
    });
    expect(companionRes.status).toBe(200);
    expect(companionRes.headers.get('content-type')).toContain('text/html');
    expect(companionRes.headers.get('x-frame-options')).toBe('DENY');
    expect(companionRes.headers.get('content-security-policy')).toContain(
      "frame-ancestors 'none'",
    );
    const companionHtml = await companionRes.text();
    expect(companionHtml).toContain('Genfeed Studio Companion');
    expect(companionHtml).toContain('/v1/remote/exchange');

    // 5. Remote companion pairing & scoped decision approval (cannot fork/operate!).
    const pairingRes = await fetch(`${address.baseUrl}/v1/remote/pairings`, {
      body: JSON.stringify({ scopes: ['studio:decide'] }),
      headers: {
        authorization: `Bearer ${address.controlToken}`,
        'content-type': 'application/json',
      },
      method: 'POST',
      signal: AbortSignal.timeout(5_000),
    });
    expect(pairingRes.status).toBe(201);
    const { pairing } = (await pairingRes.json()) as {
      pairing: { code: string };
    };

    const exchangeRes = await fetch(`${address.baseUrl}/v1/remote/exchange`, {
      body: JSON.stringify({ code: pairing.code, label: 'Phone Companion' }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
      signal: AbortSignal.timeout(5_000),
    });
    expect(exchangeRes.status).toBe(200);
    const { session, token: remoteToken } = (await exchangeRes.json()) as {
      session: { scopes: string[]; sessionId: string };
      token: string;
    };
    expect(session.scopes).toContain('studio:decide');
    expect(session.scopes).toContain('studio:read');

    // Pairing code is strictly one-time.
    const replayExchange = await fetch(
      `${address.baseUrl}/v1/remote/exchange`,
      {
        body: JSON.stringify({ code: pairing.code, label: 'Replay' }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
        signal: AbortSignal.timeout(5_000),
      },
    );
    expect(replayExchange.status).toBe(401);

    // Remote `studio:decide` session cannot invoke `studio:operate` (forking).
    const deniedFork = await fetch(
      `${address.baseUrl}/v1/threads/thread-main/fork`,
      {
        body: JSON.stringify({ title: 'Unauthorized' }),
        headers: {
          authorization: `Bearer ${remoteToken}`,
          'content-type': 'application/json',
        },
        method: 'POST',
        signal: AbortSignal.timeout(5_000),
      },
    );
    expect(deniedFork.status).toBe(401);

    // Remote `studio:decide` session CAN answer the Creative Decision Inbox card.
    const missingReasonRes = await fetch(
      `${address.baseUrl}/v1/studio/decisions/${decisionId}/answer`,
      {
        body: JSON.stringify({ optionId: 'redo' }),
        headers: {
          authorization: `Bearer ${remoteToken}`,
          'content-type': 'application/json',
        },
        method: 'POST',
        signal: AbortSignal.timeout(5_000),
      },
    );
    expect(missingReasonRes.status).toBe(400);

    const answerRes = await fetch(
      `${address.baseUrl}/v1/studio/decisions/${decisionId}/answer`,
      {
        body: JSON.stringify({ optionId: 'v2' }),
        headers: {
          authorization: `Bearer ${remoteToken}`,
          'content-type': 'application/json',
        },
        method: 'POST',
        signal: AbortSignal.timeout(5_000),
      },
    );
    expect(answerRes.status).toBe(200);
    const answeredBody = (await answerRes.json()) as {
      decision: { selectedOptionId: string; status: string };
    };
    expect(answeredBody.decision.status).toBe('answered');
    expect(answeredBody.decision.selectedOptionId).toBe('v2');

    // Revoking remote session cuts off further reads immediately.
    const revokeRes = await fetch(
      `${address.baseUrl}/v1/remote/sessions/${session.sessionId}`,
      {
        headers: { authorization: `Bearer ${address.controlToken}` },
        method: 'DELETE',
        signal: AbortSignal.timeout(5_000),
      },
    );
    expect(revokeRes.status).toBe(200);

    const afterRevokeRead = await fetch(`${address.baseUrl}/v1/studio/status`, {
      headers: { authorization: `Bearer ${remoteToken}` },
      signal: AbortSignal.timeout(5_000),
    });
    expect(afterRevokeRead.status).toBe(401);

    // 5. Ephemeral tool output stream stays outside SQLite.
    server.appendEphemeralOutput('turn-002', 'ffmpeg frame=120 fps=60\n');
    const streamRes = await fetch(`${address.baseUrl}/v1/streams/turn-002`, {
      headers: { authorization: `Bearer ${address.controlToken}` },
      signal: AbortSignal.timeout(5_000),
    });
    expect(streamRes.status).toBe(200);
    const streamBody = (await streamRes.json()) as {
      chunks: { text: string }[];
    };
    expect(streamBody.chunks).toHaveLength(1);
    expect(streamBody.chunks[0]?.text).toContain('ffmpeg frame=120');
    expect(server.listRunEvents('turn-002')).toHaveLength(0);

    // Lineage reflects both the child fork and specialist delegation.
    const lineage = server.getThreadLineage('thread-main');
    expect(lineage.childForks).toHaveLength(1);
    expect(lineage.childDelegations).toHaveLength(1);
    binding.revoke();
  });
});
