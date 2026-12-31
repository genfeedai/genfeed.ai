import { runWithActionOrigin } from '@api/action-origin/action-origin.context';
import type { AgentThreadAccessService } from '@api/collections/agent-threads/services/agent-thread-access.service';
import type { AgentThreadEngineService } from '@api/services/agent-threading/services/agent-thread-engine.service';
import { AgentTurnReplyService } from '@api/services/agent-threading/services/agent-turn-reply.service';
import { ActionOrigin, YOUTUBE_APP_ONLY_MESSAGE } from '@genfeedai/contracts';
import {
  GenerationEntryAttribution,
  GenerationEntryChannel,
} from '@genfeedai/contracts/interfaces/content/generation-entry.interface';
import { asPrismaService } from '@libs/prisma/prisma.mock';

const entry = (channel: GenerationEntryChannel) => ({
  attribution: GenerationEntryAttribution.SERVER_VERIFIED,
  channel,
});

const runFrom = (
  channel: GenerationEntryChannel | undefined,
  status = 'COMPLETED',
) => ({
  error: status === 'FAILED' ? 'Model unavailable' : null,
  result: {
    inputValues: {
      request: channel ? { generationEntry: entry(channel) } : {},
    },
  },
  status,
});

describe('AgentTurnReplyService', () => {
  const findRun = vi.fn();
  const findMessage = vi.fn();
  const getSnapshot = vi.fn();
  const assertAccess = vi.fn();
  const service = new AgentTurnReplyService(
    asPrismaService({
      agentMessage: { findFirst: findMessage },
      workflowExecution: { findFirst: findRun },
    }),
    { assertAccess } as unknown as AgentThreadAccessService,
    { getSnapshot } as unknown as AgentThreadEngineService,
  );

  const readOverMcp = () =>
    runWithActionOrigin(
      {
        generationEntry: entry(GenerationEntryChannel.MCP),
        origin: ActionOrigin.MCP,
      },
      () =>
        service.read({
          actor: { organizationId: 'org-1', userId: 'user-1' },
          runId: 'run-1',
          threadId: 'thread-1',
        }),
    );

  beforeEach(() => {
    vi.clearAllMocks();
    assertAccess.mockResolvedValue({
      thread: { source: 'mcp', userId: 'user-1' },
    });
    findRun.mockResolvedValue(runFrom(GenerationEntryChannel.MCP));
    findMessage.mockResolvedValue({ content: 'Three hooks for Monday' });
    getSnapshot.mockResolvedValue({ pendingInputRequests: [] });
  });

  it('returns the answer of a finished run', async () => {
    await expect(readOverMcp()).resolves.toEqual({
      answer: 'Three hooks for Monday',
      error: null,
      questions: [],
      runId: 'run-1',
      status: 'completed',
      threadId: 'thread-1',
    });
  });

  it("looks for the run only among the caller's own", async () => {
    await readOverMcp();

    expect(findRun.mock.calls[0]?.[0].where).toEqual({
      id: 'run-1',
      isDeleted: false,
      organizationId: 'org-1',
      threadId: 'thread-1',
      userId: 'user-1',
    });
  });

  it.each([
    ['in the app', GenerationEntryChannel.WEB],
    ['with no recorded channel', undefined],
  ])('hides a run started %s from an MCP client', async (_label, channel) => {
    findRun.mockResolvedValue(runFrom(channel));

    await expect(readOverMcp()).rejects.toThrow('Agent turn');
  });

  it('hides a run that does not exist', async () => {
    findRun.mockResolvedValue(null);

    await expect(readOverMcp()).rejects.toThrow('Agent turn');
  });

  it.each([
    ['PENDING', 'queued', null],
    ['RUNNING', 'running', null],
    ['CANCELLED', 'cancelled', null],
    ['FAILED', 'failed', 'Model unavailable'],
  ])(
    'reports a %s run as %s without an answer',
    async (stored, status, error) => {
      findRun.mockResolvedValue(runFrom(GenerationEntryChannel.MCP, stored));

      await expect(readOverMcp()).resolves.toMatchObject({
        answer: null,
        error,
        status,
      });
    },
  );

  it("returns the question this run is waiting on, and no other run's", async () => {
    const question = {
      options: [],
      prompt: 'Which product?',
      requestId: 'question-1',
      title: 'Product',
    };
    getSnapshot.mockResolvedValue({
      pendingInputRequests: [
        { ...question, runId: 'run-1' },
        { ...question, requestId: 'question-2', runId: 'run-2' },
      ],
    });

    await expect(readOverMcp()).resolves.toMatchObject({
      questions: [question],
      status: 'awaiting_input',
    });
  });

  it('says when a person still has to approve in Genfeed', async () => {
    getSnapshot.mockResolvedValue({
      activeRun: { runId: 'run-1', status: 'awaiting_confirmation' },
      pendingInputRequests: [],
    });

    await expect(readOverMcp()).resolves.toMatchObject({
      status: 'awaiting_confirmation',
    });
  });

  it('withholds YouTube data repeated from a conversation in the app', async () => {
    findMessage.mockResolvedValue({ content: 'Your YouTube views: 1,204' });
    assertAccess.mockResolvedValue({
      thread: { source: 'web', userId: 'user-1' },
    });

    await expect(readOverMcp()).resolves.toMatchObject({
      answer: YOUTUBE_APP_ONLY_MESSAGE,
    });
  });

  it('keeps an answer that names YouTube in a conversation opened over MCP', async () => {
    const content = 'YouTube is available only in the Genfeed app.';
    findMessage.mockResolvedValue({ content });

    await expect(readOverMcp()).resolves.toMatchObject({ answer: content });
  });
});
