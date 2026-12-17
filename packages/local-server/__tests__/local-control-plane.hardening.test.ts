import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  type LocalControlPlaneFetch,
  LocalControlPlaneServer,
  type LocalControlPlaneServerAddress,
} from '../src/local-control-plane.server';

const UPSTREAM_ENDPOINT = 'https://mcp.genfeed.ai/mcp';

function jsonFetch(
  body: Record<string, unknown> = { ok: true },
): LocalControlPlaneFetch {
  return async () => ({
    headers: new Headers({ 'content-type': 'application/json' }),
    status: 200,
    text: async () => JSON.stringify(body),
  });
}

/**
 * Sends an HTTP POST whose body is held back until `release()` is called, so a
 * test can change server state while the upload is still in flight.
 * `accepted` resolves once the server has dispatched the request to its handler
 * (signalled by the `100 Continue` reply to `Expect: 100-continue`).
 */
function startSlowPost(params: {
  body: string;
  headers: Record<string, string>;
  url: string;
}): {
  accepted: Promise<void>;
  release: () => void;
  result: Promise<{ body: string; status: number }>;
} {
  let release: () => void = () => undefined;
  let markAccepted: () => void = () => undefined;
  const accepted = new Promise<void>((resolve) => {
    markAccepted = resolve;
  });
  const result = new Promise<{ body: string; status: number }>(
    (resolve, reject) => {
      const request = http.request(
        params.url,
        {
          headers: {
            ...params.headers,
            'content-length': Buffer.byteLength(params.body),
            expect: '100-continue',
          },
          method: 'POST',
        },
        (response) => {
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => chunks.push(chunk));
          response.on('end', () =>
            resolve({
              body: Buffer.concat(chunks).toString('utf8'),
              status: response.statusCode ?? 0,
            }),
          );
        },
      );
      request.on('error', reject);
      request.on('continue', markAccepted);
      request.flushHeaders();
      release = () => {
        request.end(params.body);
      };
    },
  );
  return { accepted, release: () => release(), result };
}

describe('LocalControlPlaneServer hardening', () => {
  const servers: LocalControlPlaneServer[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const server of servers.splice(0)) {
      await server.stop();
    }
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  });

  async function startServer(
    fetchImpl: LocalControlPlaneFetch = jsonFetch(),
    databasePath = ':memory:',
  ): Promise<{
    address: LocalControlPlaneServerAddress;
    server: LocalControlPlaneServer;
  }> {
    const server = new LocalControlPlaneServer({ databasePath, fetchImpl });
    servers.push(server);
    const address = await server.start();
    return { address, server };
  }

  async function pairRemote(
    address: LocalControlPlaneServerAddress,
    scopes: string[],
  ): Promise<{ sessionId: string; token: string }> {
    const pairing = (await (
      await fetch(`${address.baseUrl}/v1/remote/pairings`, {
        body: JSON.stringify({ scopes }),
        headers: { authorization: `Bearer ${address.controlToken}` },
        method: 'POST',
      })
    ).json()) as { pairing: { code: string } };
    const exchanged = (await (
      await fetch(`${address.baseUrl}/v1/remote/exchange`, {
        body: JSON.stringify({ code: pairing.pairing.code, scopes }),
        method: 'POST',
      })
    ).json()) as { session: { sessionId: string }; token: string };
    return { sessionId: exchanged.session.sessionId, token: exchanged.token };
  }

  it('shuts down promptly while an SSE stream subscriber is still connected', async () => {
    const { address, server } = await startServer();
    const streamResponse = await fetch(`${address.baseUrl}/v1/streams/turn-1`, {
      headers: {
        accept: 'text/event-stream',
        authorization: `Bearer ${address.controlToken}`,
      },
    });
    expect(streamResponse.status).toBe(200);

    // A hang here fails the test through the explicit timeout below.
    await server.stop();
  }, 8_000);

  it('stops delivering SSE chunks once the remote session is revoked mid-stream', async () => {
    const { address, server } = await startServer();
    const remote = await pairRemote(address, ['studio:read']);

    const streamResponse = await fetch(`${address.baseUrl}/v1/streams/turn-1`, {
      headers: {
        accept: 'text/event-stream',
        authorization: `Bearer ${remote.token}`,
      },
    });
    expect(streamResponse.status).toBe(200);
    const reader = streamResponse.body?.getReader();
    if (!reader) {
      throw new Error('Expected a streaming body.');
    }

    server.appendEphemeralOutput('turn-1', 'visible-before-revoke');
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain(
      'visible-before-revoke',
    );

    const revoke = await fetch(
      `${address.baseUrl}/v1/remote/sessions/${remote.sessionId}`,
      {
        headers: { authorization: `Bearer ${address.controlToken}` },
        method: 'DELETE',
      },
    );
    expect(revoke.status).toBe(200);

    server.appendEphemeralOutput('turn-1', 'leaked-after-revoke');
    // The server must end the stream; a stream left open fails via the timeout.
    let received = '';
    for (;;) {
      const next = await reader.read();
      if (next.done) {
        break;
      }
      received += new TextDecoder().decode(next.value);
    }
    expect(received).not.toContain('leaked-after-revoke');
  }, 8_000);

  it('rejects a gateway call whose turn token is revoked while the body uploads, without reaching upstream', async () => {
    let upstreamCalls = 0;
    const { server } = await startServer(async () => {
      upstreamCalls += 1;
      return {
        headers: new Headers({ 'content-type': 'application/json' }),
        status: 200,
        text: async () => '{}',
      };
    });
    const binding = server.bindTurn({
      threadId: 'thread-a',
      turnId: 'turn-a',
      upstreamEndpoint: UPSTREAM_ENDPOINT,
      upstreamToken: 'gf_secret',
    });

    const slow = startSlowPost({
      body: JSON.stringify({ id: 1, jsonrpc: '2.0', method: 'tools/list' }),
      headers: {
        authorization: `Bearer ${binding.turnToken}`,
        'content-type': 'application/json',
      },
      url: binding.endpoint,
    });
    await slow.accepted;
    binding.revoke();
    slow.release();

    const result = await slow.result;
    expect(result.status).toBe(401);
    expect(upstreamCalls).toBe(0);
  });

  it('relays SSE upstream frames incrementally and still extracts outputs', async () => {
    let releaseSecondFrame: () => void = () => undefined;
    const secondFrameGate = new Promise<void>((resolve) => {
      releaseSecondFrame = resolve;
    });
    const encoder = new TextEncoder();
    const firstFrame = `data: ${JSON.stringify({
      id: 7,
      jsonrpc: '2.0',
      method: 'notifications/progress',
      params: { progress: 1 },
    })}\n\n`;
    const secondFrame = `data: ${JSON.stringify({
      id: 7,
      jsonrpc: '2.0',
      result: {
        structuredContent: {
          assetId: 'img-7',
          imageUrl: 'https://cdn.example.com/seven.png',
          title: 'Seven',
        },
      },
    })}\n\n`;

    const { server } = await startServer(async () => ({
      body: new ReadableStream<Uint8Array>({
        async start(controller) {
          controller.enqueue(
            encoder.encode(firstFrame + secondFrame.slice(0, -2)),
          );
          controller.enqueue(encoder.encode('\r\n\r\n'));
          await secondFrameGate;
          controller.enqueue(encoder.encode(secondFrame));
          controller.close();
        },
      }),
      headers: new Headers({ 'content-type': 'text/event-stream' }),
      status: 200,
      text: async () => firstFrame + secondFrame,
    }));
    server.recordRunStart({
      runtimeKey: 'local/claude-cli',
      threadId: 'thread-s',
      turnId: 'turn-s',
    });
    const seen: string[] = [];
    const binding = server.bindTurn({
      onOutputs: (outputs) => {
        seen.push(...outputs.map((output) => output.assetId ?? ''));
      },
      threadId: 'thread-s',
      turnId: 'turn-s',
      upstreamEndpoint: UPSTREAM_ENDPOINT,
      upstreamToken: 'gf_secret',
    });

    const response = await fetch(binding.endpoint, {
      body: JSON.stringify({
        id: 7,
        jsonrpc: '2.0',
        method: 'tools/call',
        params: { arguments: {}, name: 'generate_media' },
      }),
      headers: {
        accept: 'text/event-stream',
        authorization: `Bearer ${binding.turnToken}`,
        'content-type': 'application/json',
      },
      method: 'POST',
    });
    const reader = response.body?.getReader();
    if (!reader) {
      throw new Error('Expected a streaming body.');
    }

    // The first frame must arrive while the upstream is still open.
    const first = await reader.read();
    expect(new TextDecoder().decode(first.value)).toContain(
      'notifications/progress',
    );

    const beforeEof = [...seen];
    releaseSecondFrame();
    expect(beforeEof).toEqual(['img-7']);
    let rest = '';
    for (;;) {
      const next = await reader.read();
      if (next.done) {
        break;
      }
      rest += new TextDecoder().decode(next.value);
    }
    expect(rest).toContain('img-7');
    expect(seen).toEqual(['img-7']);
  });

  it('forwards the Streamable HTTP routing headers to the upstream', async () => {
    let forwarded: Record<string, string> = {};
    const { server } = await startServer(async (_url, init) => {
      forwarded = init.headers;
      return {
        headers: new Headers({ 'content-type': 'application/json' }),
        status: 200,
        text: async () => '{}',
      };
    });
    const binding = server.bindTurn({
      threadId: 'thread-h',
      turnId: 'turn-h',
      upstreamEndpoint: UPSTREAM_ENDPOINT,
      upstreamToken: 'gf_secret',
    });
    await fetch(binding.endpoint, {
      body: '{}',
      headers: {
        authorization: `Bearer ${binding.turnToken}`,
        'content-type': 'application/json',
        'mcp-method': 'tools/call',
        'mcp-name': 'generate_media',
      },
      method: 'POST',
    });
    expect(forwarded['mcp-method']).toBe('tools/call');
    expect(forwarded['mcp-name']).toBe('generate_media');
  });

  it('does not fork a thread when the remote session is revoked while the body uploads', async () => {
    const { address, server } = await startServer();
    const remote = await pairRemote(address, ['studio:operate']);

    const slow = startSlowPost({
      body: JSON.stringify({ childThreadId: 'child-x' }),
      headers: {
        authorization: `Bearer ${remote.token}`,
        'content-type': 'application/json',
      },
      url: `${address.baseUrl}/v1/threads/parent-1/fork`,
    });
    await slow.accepted;
    server.revokeRemoteSession(remote.sessionId);
    slow.release();

    expect((await slow.result).status).toBe(401);
    expect(server.getThreadLineage('parent-1').childForks).toHaveLength(0);
  });

  it('does not publish a local-only branch without an authoritative child', async () => {
    const { server } = await startServer();
    await expect(
      server.forkThread({ parentThreadId: 'parent' }),
    ).rejects.toThrow();
    expect(server.getThreadLineage('parent').childForks).toEqual([]);
  });

  it('rejects a fork or delegation that reuses an unrelated thread id', async () => {
    const { address, server } = await startServer();
    server.recordRunStart({
      runtimeKey: 'local/claude-cli',
      threadId: 'victim-thread',
      turnId: 'turn-victim',
    });

    const forkResponse = await fetch(
      `${address.baseUrl}/v1/threads/parent-1/fork`,
      {
        body: JSON.stringify({ childThreadId: 'victim-thread' }),
        headers: { authorization: `Bearer ${address.controlToken}` },
        method: 'POST',
      },
    );
    expect(forkResponse.status).toBe(400);

    const delegationResponse = await fetch(
      `${address.baseUrl}/v1/studio/delegations`,
      {
        body: JSON.stringify({
          brief: 'b',
          childThreadId: 'victim-thread',
          parentThreadId: 'parent-1',
          role: 'social_copywriter',
          title: 't',
        }),
        headers: { authorization: `Bearer ${address.controlToken}` },
        method: 'POST',
      },
    );
    expect(delegationResponse.status).toBe(400);
    expect(server.listDelegations('parent-1')).toHaveLength(0);
  });

  describe('studio MCP scoping', () => {
    async function callStudio(
      binding: { turnToken: string },
      address: LocalControlPlaneServerAddress,
      name: string,
      args: Record<string, unknown>,
    ): Promise<{
      isError?: boolean;
      structuredContent?: Record<string, unknown>;
    }> {
      const response = await fetch(address.studioMcpUrl, {
        body: JSON.stringify({
          id: 1,
          jsonrpc: '2.0',
          method: 'tools/call',
          params: { arguments: args, name },
        }),
        headers: {
          authorization: `Bearer ${binding.turnToken}`,
          'content-type': 'application/json',
        },
        method: 'POST',
      });
      const payload = (await response.json()) as {
        result: {
          isError?: boolean;
          structuredContent?: Record<string, unknown>;
        };
      };
      return payload.result;
    }

    it('keeps the parent brand and requires a catalog workflow for delegated work', async () => {
      const { server, address } = await startServer();
      const owner = server.bindTurn({
        threadId: 'lead',
        turnId: 'lead-turn',
        brandId: 'brand-a',
        upstreamEndpoint: UPSTREAM_ENDPOINT,
        upstreamToken: 'gf_secret',
      });
      const delegate = (fields: Record<string, string>) =>
        callStudio(owner, address, 'delegate_content_task', {
          brief: 'Brief',
          title: 'Title',
          role: 'visual_thumbnail',
          ...fields,
        });
      expect((await delegate({ brandId: 'brand-b' })).isError).toBe(true);
      expect(
        (await delegate({ workflowSlug: 'missing-workflow' })).isError,
      ).toBe(true);
      expect(server.listDelegations()).toEqual([]);
      expect((await delegate({})).structuredContent).toMatchObject({
        delegation: {
          brandId: 'brand-a',
          workflowSlug: 'youtube-thumbnail-variations',
        },
      });
    });

    it('keeps delegation status and cancel scoped to the calling parent thread', async () => {
      const { address, server } = await startServer();
      const owner = server.bindTurn({
        threadId: 'thread-owner',
        turnId: 'turn-owner',
        upstreamEndpoint: UPSTREAM_ENDPOINT,
        upstreamToken: 'gf_a',
      });
      const stranger = server.bindTurn({
        threadId: 'thread-stranger',
        turnId: 'turn-stranger',
        upstreamEndpoint: UPSTREAM_ENDPOINT,
        upstreamToken: 'gf_b',
      });
      const delegation = server.delegateTask({
        brief: 'brief',
        parentThreadId: 'thread-owner',
        role: 'social_copywriter',
        title: 'Task',
      });

      const foreignStatus = await callStudio(
        stranger,
        address,
        'content_task_status',
        { taskId: delegation.taskId },
      );
      expect(foreignStatus.isError).toBe(true);

      const foreignCancel = await callStudio(
        stranger,
        address,
        'content_task_cancel',
        { taskId: delegation.taskId },
      );
      expect(foreignCancel.isError).toBe(true);
      expect(server.getDelegation(delegation.taskId)?.status).toBe('queued');

      const ownStatus = await callStudio(
        owner,
        address,
        'content_task_status',
        { taskId: delegation.taskId },
      );
      expect(ownStatus.isError).toBeUndefined();

      const ownCancel = await callStudio(
        owner,
        address,
        'content_task_cancel',
        { taskId: delegation.taskId },
      );
      expect(ownCancel.isError).toBeUndefined();
      expect(server.getDelegation(delegation.taskId)?.status).toBe('cancelled');
    });

    it('resumes only the requesting turn with answers and withdrawals', async () => {
      const { server, address } = await startServer();
      const bind = (turnId: string) =>
        server.bindTurn({
          threadId: 'thread',
          turnId,
          upstreamEndpoint: UPSTREAM_ENDPOINT,
          upstreamToken: 'gf_secret',
        });
      const owner = bind('owner');
      const other = bind('other');
      const request = async () => {
        await callStudio(owner, address, 'studio_request_decision', {
          kind: 'variation_pick',
          title: 'Pick',
          options: [{ id: 'a', label: 'A' }],
        });
        return server.listDecisions('pending')[0].decisionId;
      };
      const decisionId = await request();
      const status = (id: string) =>
        callStudio(owner, address, 'studio_decision_status', {
          decisionId: id,
        });
      expect((await status(decisionId)).structuredContent).toMatchObject({
        decision: { status: 'pending' },
      });
      server.answerDecision({ decisionId, optionId: 'a', reason: 'Best' });
      expect((await status(decisionId)).structuredContent).toMatchObject({
        decision: { status: 'answered', selectedOptionId: 'a', reason: 'Best' },
      });
      expect(
        (
          await callStudio(other, address, 'studio_decision_status', {
            decisionId,
          })
        ).isError,
      ).toBe(true);
      const next = await request();
      server.withdrawDecision(next, 'Stop');
      expect((await status(next)).structuredContent).toMatchObject({
        decision: { status: 'withdrawn', reason: 'Stop' },
      });
    });

    it('rejects decision requests with duplicate option ids', async () => {
      const { address, server } = await startServer();
      const binding = server.bindTurn({
        threadId: 'thread-d',
        turnId: 'turn-d',
        upstreamEndpoint: UPSTREAM_ENDPOINT,
        upstreamToken: 'gf_a',
      });
      const result = await callStudio(
        binding,
        address,
        'studio_request_decision',
        {
          kind: 'variation_pick',
          options: [
            { id: 'a', label: 'One' },
            { id: ' a ', label: 'Two' },
          ],
          title: 'Pick',
        },
      );
      expect(result.isError).toBe(true);
      expect(server.listDecisions()).toHaveLength(0);
    });

    it('does not run a studio call whose turn is revoked while the body uploads', async () => {
      const { address, server } = await startServer();
      const binding = server.bindTurn({
        threadId: 'thread-r',
        turnId: 'turn-r',
        upstreamEndpoint: UPSTREAM_ENDPOINT,
        upstreamToken: 'gf_a',
      });
      const slow = startSlowPost({
        body: JSON.stringify({
          id: 1,
          jsonrpc: '2.0',
          method: 'tools/call',
          params: {
            arguments: { brief: 'b', role: 'social_copywriter', title: 't' },
            name: 'delegate_content_task',
          },
        }),
        headers: {
          authorization: `Bearer ${binding.turnToken}`,
          'content-type': 'application/json',
        },
        url: address.studioMcpUrl,
      });
      await slow.accepted;
      binding.revoke();
      slow.release();
      expect((await slow.result).status).toBe(401);
      expect(server.listDelegations('thread-r')).toHaveLength(0);
    });
  });

  it('isolates studio data per storage partition when switching accounts', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-partition-'));
    tempDirs.push(dir);
    const accountA = path.join(dir, 'a', 'studio.sqlite');
    const accountB = path.join(dir, 'b', 'studio.sqlite');
    fs.mkdirSync(path.dirname(accountA), { recursive: true });
    fs.mkdirSync(path.dirname(accountB), { recursive: true });

    const { server } = await startServer(jsonFetch(), accountA);
    server.recordRunStart({
      runtimeKey: 'local/claude-cli',
      threadId: 'thread-a',
      turnId: 'turn-a-1',
    });
    const binding = server.bindTurn({
      threadId: 'thread-a',
      turnId: 'turn-a-1',
      upstreamEndpoint: UPSTREAM_ENDPOINT,
      upstreamToken: 'gf_a',
    });
    server.appendEphemeralOutput('turn-a-1', 'secret-a');

    expect(server.switchStorage(accountB)).toBe(true);
    expect(server.getDatabasePath()).toBe(accountB);
    expect(server.getRun('turn-a-1')).toBeNull();
    expect(server.getEphemeralOutput('turn-a-1')).toEqual([]);
    // The previous account's turn token no longer resolves.
    const stale = await fetch(binding.endpoint, {
      body: '{}',
      headers: { authorization: `Bearer ${binding.turnToken}` },
      method: 'POST',
    });
    expect(stale.status).toBe(401);

    expect(server.switchStorage(accountB)).toBe(false);
    expect(server.switchStorage(accountA)).toBe(true);
    expect(server.getRun('turn-a-1')?.threadId).toBe('thread-a');
  });
});
