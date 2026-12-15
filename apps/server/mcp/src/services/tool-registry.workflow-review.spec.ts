import { createMockLogger } from '@libs/logger/logger.mock';
import type { ConfigService } from '@mcp/config/config.service';
import { ClientService } from '@mcp/services/client.service';
import {
  createApprovalPromptCodec,
  promptForApproval,
  readApprovalPromptRound,
} from '@mcp/services/mcp-approval-prompt.util';
import { createCardApprovalProofs } from '@mcp/services/mcp-card-approval-proof.util';
import { createEndpointRegistries } from '@mcp/services/tool-registry.endpoints.testing';
import { McpUpstreamError } from '@mcp/tools/mcp-tool-error';
import { CARD_APPROVAL_PROOF_META_KEY } from '@mcp/ui/card-approval-proof';
import type { ServerContext } from '@modelcontextprotocol/server';
import type { HttpService } from '@nestjs/axios';
import { describe, expect, it, vi } from 'vitest';

const inspect = {
  name: 'check_job',
  arguments: { action: 'workflow_run', input: { runId: 'run-1' } },
};
const media = 'https://cdn.genfeed.ai/frame.jpg';
const gate = {
  nodeId: 'review',
  requestedAt: '2026-12-01T10:00:00Z',
  inputCaption: 'Review this caption',
  inputMedia: media,
};
function setup() {
  const logger = createMockLogger();
  const attrs = {
    organizationId: 'org',
    workflowId: 'workflow',
    status: 'RUNNING',
    metadata: {
      pendingApproval: { ...gate },
      agentScope: {
        threadId: 'thread',
        contextVersion: 3,
        organizationId: 'org',
      },
    },
    accounting: {
      estimate: { nodes: [{ model: 'model-a' }] },
      estimatedCredits: 3.25,
    },
    nodeResults: [
      {
        nodeId: 'review',
        nodeType: 'reviewGate',
        output: {
          approvalStatus: 'pending',
          inputMediaUrls: [media, 'https://cdn.genfeed.ai/clip.mp4'],
        },
      },
    ],
  };
  const writes: unknown[] = [];
  const http = {
    get: async (url: string) =>
      url === '/workflow-executions/run-1'
        ? { data: { data: { id: 'run-1', attributes: attrs } } }
        : { data: {} },
    post: async (url: string, body: Record<string, unknown>) => {
      writes.push({ url, body });
      attrs.status = body.approved ? 'COMPLETED' : 'FAILED';
      return {
        data: {
          data: {
            executionId: 'run-1',
            nodeId: 'review',
            status: body.approved ? 'approved' : 'rejected',
          },
        },
      };
    },
  };
  const client = new ClientService(
    logger,
    { axiosRef: { create: () => http } } as unknown as HttpService,
    { get: () => undefined } as unknown as ConfigService,
  );
  vi.spyOn(client, 'evaluateMcpToolResult').mockResolvedValue({
    outcome: 'allowed',
    content: '',
  });
  const registry = createEndpointRegistries(
    client,
    logger,
    'user',
    createCardApprovalProofs('key', { userId: 'member' }) ?? undefined,
  );
  const read = async () =>
    (await registry.handleToolCall(inspect)) as {
      content: { text: string }[];
      _meta: Record<string, string>;
      structuredContent: {
        genfeedCards: { cards: { actions: { approvalId: string }[] }[] };
      };
    };
  async function card() {
    const result = await read();
    const approvalId =
      result.structuredContent.genfeedCards.cards[0].actions[0].approvalId;
    return {
      approvalId,
      cardProof: result._meta[CARD_APPROVAL_PROOF_META_KEY],
    };
  }
  return { attrs, writes, card, read, registry, client };
}

describe('workflow reviews in MCP', () => {
  it('shows the recorded inputs and run quote with a view-only proof', async () => {
    const result = await setup().read();
    expect(result.structuredContent.genfeedCards.cards[0]).toMatchObject({
      description: gate.inputCaption,
      media: [{ url: media }, { url: 'https://cdn.genfeed.ai/clip.mp4' }],
      actions: [{ label: 'Approve' }, { label: 'Reject' }],
    });
    const text = JSON.stringify(result.content);
    for (const value of [gate.inputCaption, media, 'model-a', '3.25'])
      expect(text).toContain(value);
    const proof = result._meta[CARD_APPROVAL_PROOF_META_KEY];
    expect(proof).toBeTruthy();
    expect(
      JSON.stringify([result.content, result.structuredContent]),
    ).not.toContain(proof);
  });
  it('hydrates a newly started run without starting another execution', async () => {
    const { registry, client, writes } = setup();
    vi.spyOn(client, 'executeAgentTool').mockResolvedValue({
      success: true,
      creditsUsed: 0,
      data: { id: 'run-1', workflowId: 'workflow', status: 'RUNNING' },
    });
    const result = await registry.handleToolCall({
      name: 'manage_workflow',
      arguments: { action: 'execute', input: { workflowId: 'workflow' } },
    });
    expect(result).toMatchObject({
      structuredContent: {
        genfeedCards: {
          cards: [
            {
              description: gate.inputCaption,
              actions: [{ label: 'Approve' }, { label: 'Reject' }],
            },
          ],
        },
      },
      _meta: { [CARD_APPROVAL_PROOF_META_KEY]: expect.any(String) },
    });
    expect(writes).toEqual([]);
  });
  it('answers direct runs without inventing a thread or charge', async () => {
    const { registry, attrs, read, card, writes } = setup();
    Reflect.deleteProperty(attrs.metadata, 'agentScope');
    Reflect.deleteProperty(attrs, 'accounting');
    const result = await read();
    expect(JSON.stringify(result.structuredContent.genfeedCards)).not.toMatch(
      /Run quote|Run cost|Models/,
    );
    await registry.handleToolCall({
      name: 'answer_approval',
      arguments: { ...(await card()), decision: 'approve' },
    });
    expect(writes).toEqual([
      {
        url: '/workflows/workflow/executions/run-1/approve',
        body: { nodeId: 'review', approved: true },
      },
    ]);
  });
  it('reports a tenant-scoped read refusal without disclosing the other run', async () => {
    const { registry, client, card, writes } = setup();
    const args = await card();
    vi.spyOn(client.workflows, 'getWorkflowRun').mockRejectedValue(
      new McpUpstreamError('private', { status: 404 }),
    );
    const answer = await registry.handleToolCall({
      name: 'answer_approval',
      arguments: { ...args, decision: 'approve' },
    });
    expect(answer).toMatchObject({
      isError: true,
      content: [{ text: expect.stringMatching(/organization/i) }],
    });
    expect(writes).toEqual([]);
  });
  it('does not present a stale answer as success when the API wins the race', async () => {
    const { registry, client, card } = setup();
    vi.spyOn(client.workflows, 'submitWorkflowReview').mockRejectedValue(
      new McpUpstreamError('already resolved', { status: 400 }),
    );
    expect(
      await registry.handleToolCall({
        name: 'answer_approval',
        arguments: { ...(await card()), decision: 'approve' },
      }),
    ).toMatchObject({
      isError: true,
      structuredContent: { code: 'approval_stale' },
    });
  });
  it.each(['approve', 'decline'])(
    'sends %s once for the exact run, node and thread',
    async (decision) => {
      const { card, registry, writes, attrs } = setup();
      const call = {
        name: 'answer_approval',
        arguments: { ...(await card()), decision },
      };
      const answer = await registry.handleToolCall(call);
      expect(answer.content).toMatchObject([
        {
          text: expect.stringMatching(
            decision === 'approve' ? /resumed/i : /stopped/i,
          ),
        },
      ]);
      expect(attrs.status).toBe(
        decision === 'approve' ? 'COMPLETED' : 'FAILED',
      );
      expect(await registry.handleToolCall(call)).toMatchObject({
        isError: true,
        structuredContent: { code: 'approval_stale' },
      });
      expect(writes).toEqual([
        {
          url: '/workflows/workflow/executions/run-1/approve',
          body: {
            nodeId: 'review',
            approved: decision === 'approve',
            threadId: 'thread',
            expectedContextVersion: 3,
          },
        },
      ]);
    },
  );
  it.each(['organization', 'node', 'context', 'caption', 'request'])(
    'refuses a changed %s',
    async (change) => {
      const { card, registry, writes, attrs } = setup();
      const args = await card();
      if (change === 'organization') attrs.organizationId = 'other';
      if (change === 'node') attrs.metadata.pendingApproval.nodeId = 'next';
      if (change === 'caption')
        attrs.metadata.pendingApproval.inputCaption = 'replacement';
      if (change === 'context') attrs.metadata.agentScope.contextVersion++;
      if (change === 'request')
        attrs.metadata.pendingApproval.requestedAt = 'later';
      expect(
        await registry.handleToolCall({
          name: 'answer_approval',
          arguments: { ...args, decision: 'approve' },
        }),
      ).toMatchObject({ isError: true });
      expect(writes).toEqual([]);
    },
  );
  it('never treats a model confirmation or a forged proof as a click', async () => {
    const { registry, writes, card } = setup();
    const { approvalId } = await card();
    for (const cardProof of [undefined, 'made-up']) {
      expect(
        await registry.handleToolCall({
          name: 'answer_approval',
          arguments: {
            approvalId,
            confirmed: true,
            cardProof,
            decision: 'approve',
          },
        }),
      ).toMatchObject({ isError: true });
    }
    expect(writes).toEqual([]);
  });
  it('refuses another member’s proof and a prompt retried against another run', async () => {
    const { registry, card, client, writes } = setup();
    const args = await card();
    const other = createEndpointRegistries(
      client,
      createMockLogger(),
      'user',
      createCardApprovalProofs('key', { userId: 'other' }) ?? undefined,
    );
    expect(
      await other.handleToolCall({
        name: 'answer_approval',
        arguments: { ...args, decision: 'approve' },
      }),
    ).toMatchObject({ isError: true });
    expect(
      await registry.handleToolCall({
        ...inspect,
        arguments: { action: 'workflow_run', input: { runId: 'other' } },
        approvalAnswer: { approvalId: args.approvalId, decision: 'approve' },
      }),
    ).toMatchObject({ isError: true });
    expect(writes).toEqual([]);
  });
  it('withholds the proof when a reference cannot be shown safely', async () => {
    const { read, attrs } = setup();
    attrs.nodeResults[0].output.inputMediaUrls.push('javascript:invalid');
    const result = await read();
    expect(result._meta?.[CARD_APPROVAL_PROOF_META_KEY]).toBeUndefined();
    expect(
      result.structuredContent.genfeedCards.cards[0].actions,
    ).toBeUndefined();
  });
  it.each(['accept', 'decline', 'cancel'])(
    'settles signed elicitation %s without a card',
    async (action) => {
      const { read, registry, writes, attrs } = setup();
      const codec = createApprovalPromptCodec('key', 'token');
      if (!codec) throw new Error('missing codec');
      const ctx = {
        mcpReq: {
          method: 'tools/call',
          inputResponses: { approval: { action } },
        },
      } as unknown as ServerContext;
      const prompt = await promptForApproval(
        codec,
        ctx,
        { args: inspect.arguments, toolName: inspect.name },
        await read(),
      );
      const question = JSON.stringify(prompt?.inputRequests);
      for (const value of [gate.inputCaption, media, 'model-a', '3.25'])
        expect(question).toContain(value);
      const state = await codec.verify(prompt?.requestState ?? '', ctx);
      const round = readApprovalPromptRound(
        {
          ...ctx,
          mcpReq: { ...ctx.mcpReq, requestState: () => state },
        } as unknown as ServerContext,
        inspect.name,
      );
      await registry.handleToolCall({
        ...inspect,
        approvalAnswer: round.answer,
      });
      expect(attrs.status).toBe(
        action === 'accept'
          ? 'COMPLETED'
          : action === 'decline'
            ? 'FAILED'
            : 'RUNNING',
      );
      if (action === 'cancel') expect(writes).toEqual([]);
    },
  );
});
