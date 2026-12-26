import { createHash } from 'node:crypto';
import { MCP_WORKFLOW_REVIEW_PROOF_HEADER } from '@genfeedai/contracts';
import { testId } from '@helpers/testing/test-id.helper';
import { asConfigService } from '@libs/config/config.mock';
import { createMockLogger } from '@libs/logger/logger.mock';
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

const WORKFLOW_ID = testId('workflow');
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
    workflowId: WORKFLOW_ID,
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
  const proofs: unknown[] = [];
  const library: Record<string, string> = {};
  let reads = 0;
  const http = {
    get: async (url: string) => {
      if (url === '/workflow-executions/run-1')
        return { data: { data: { id: 'run-1', attributes: attrs } } };
      if (!url.startsWith('/ingredients/batch?ids=')) return { data: {} };
      // Every read signs the Library URL again.
      reads++;
      return {
        data: {
          data: decodeURIComponent(url.split('=')[1])
            .split(',')
            .filter((id) => library[id])
            .map((id) => ({
              id,
              attributes: {
                category: library[id],
                cdnUrl: `https://cdn.genfeed.ai/${id}?signature=${reads}`,
              },
            })),
        },
      };
    },
    post: async (
      url: string,
      body: Record<string, unknown>,
      config?: { headers?: Record<string, string> },
    ) => {
      writes.push({ url, body });
      proofs.push(config?.headers?.[MCP_WORKFLOW_REVIEW_PROOF_HEADER]);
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
    asConfigService({
      get: (key: string) =>
        key === 'GENFEEDAI_API_KEY' ? 'internal-service-key' : undefined,
    }),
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
  return { attrs, writes, proofs, library, card, read, registry, client };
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
      data: { id: 'run-1', workflowId: WORKFLOW_ID, status: 'RUNNING' },
    });
    // This workflow publishes nothing, so it runs without an approval.
    vi.spyOn(client, 'readPublishApproval').mockResolvedValue({
      requiresApproval: false,
    });
    const result = await registry.handleToolCall({
      name: 'manage_workflow',
      arguments: { action: 'execute', input: { workflowId: WORKFLOW_ID } },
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
        url: `/workflows/${WORKFLOW_ID}/executions/run-1/approve`,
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
  it('says the run still waits and where to answer when the API refuses the answer', async () => {
    const { registry, client, card, attrs } = setup();
    vi.spyOn(client.workflows, 'submitWorkflowReview').mockRejectedValue(
      new McpUpstreamError('Required roles', { status: 403 }),
    );
    const answer = await registry.handleToolCall({
      name: 'answer_approval',
      arguments: { ...(await card()), decision: 'approve' },
    });
    expect(answer).toMatchObject({
      isError: true,
      structuredContent: { code: 'approval_not_run' },
    });
    const text = JSON.stringify(answer.content);
    expect(text).toMatch(/still waiting/);
    expect(text).toContain('/automation/runs/run-1');
    expect(attrs.status).toBe('RUNNING');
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
    'sends %s once for the exact run, node and thread, with its proof',
    async (decision) => {
      const { card, registry, writes, proofs, attrs } = setup();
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
          url: `/workflows/${WORKFLOW_ID}/executions/run-1/approve`,
          body: {
            nodeId: 'review',
            approved: decision === 'approve',
            threadId: 'thread',
            expectedContextVersion: 3,
          },
        },
      ]);
      // Without this proof the API refuses the answer as the key's own.
      expect(proofs).toEqual([
        createHash('sha256')
          .update(
            `internal-service-key:workflow-review:["run-1","review",${decision === 'approve'}]`,
          )
          .digest('base64url'),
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
  it.each(['approve', 'decline'])(
    'shows a Library asset passed by id and accepts %s',
    async (decision) => {
      const { attrs, library, read, card, registry, writes } = setup();
      library.asset1 = 'IMAGE';
      Object.assign(attrs.metadata.pendingApproval, {
        inputMedia: 'asset1',
        rawMedia: 'asset1',
      });
      attrs.nodeResults[0].output.inputMediaUrls = [];
      expect(
        (await read()).structuredContent.genfeedCards.cards[0],
      ).toMatchObject({
        media: [
          {
            kind: 'image',
            url: expect.stringContaining('https://cdn.genfeed.ai/asset1?'),
          },
        ],
        actions: [{ label: 'Approve' }, { label: 'Reject' }],
      });
      await registry.handleToolCall({
        name: 'answer_approval',
        arguments: { ...(await card()), decision },
      });
      expect(writes).toMatchObject([
        { body: { nodeId: 'review', approved: decision === 'approve' } },
      ]);
    },
  );
  it('shows Library ids next to URLs, in order and with their kind', async () => {
    const { attrs, library, read } = setup();
    library.asset1 = 'VIDEO';
    attrs.nodeResults[0].output.inputMediaUrls = [media, 'asset1'];
    expect(
      (await read()).structuredContent.genfeedCards.cards[0],
    ).toMatchObject({
      media: [
        { kind: 'image', url: media },
        { kind: 'video', url: expect.stringContaining('/asset1?') },
      ],
      actions: [{ label: 'Approve' }, { label: 'Reject' }],
    });
  });
  it('refuses an answer after the Library asset was swapped', async () => {
    const { attrs, library, card, registry, writes } = setup();
    Object.assign(library, { asset1: 'IMAGE', asset2: 'IMAGE' });
    attrs.nodeResults[0].output.inputMediaUrls = ['asset1'];
    const args = await card();
    attrs.nodeResults[0].output.inputMediaUrls = ['asset2'];
    expect(
      await registry.handleToolCall({
        name: 'answer_approval',
        arguments: { ...args, decision: 'approve' },
      }),
    ).toMatchObject({ isError: true });
    expect(writes).toEqual([]);
  });
  it('withholds the proof when a Library asset cannot be read', async () => {
    const { attrs, read } = setup();
    attrs.nodeResults[0].output.inputMediaUrls = ['unknown'];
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
