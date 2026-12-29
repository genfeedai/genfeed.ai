import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { selectActiveRun } from '@genfeedai/agent/stores/agent-chat.store.run';
import { formatAgentError } from '@genfeedai/agent/utils/format-agent-error.util';
import { sendRemoteMessage } from '@genfeedai/agent/utils/send-remote-message.util';
import { AgentThreadStatus } from '@genfeedai/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const THREAD_ID = 'thread-1';
const WAITING = { status: 'waiting' } as const;
const STARTED = { status: 'started' } as const;

describe('sendRemoteMessage', () => {
  const apiService = { getRemoteMessage: vi.fn(), sendRemoteMessage: vi.fn() };
  const onStarted = vi.fn();
  const store = () => useAgentChatStore.getState();
  const send = (options?: Parameters<typeof sendRemoteMessage>[0]['options']) =>
    sendRemoteMessage({
      apiService: apiService as never,
      content: 'Plan my week',
      describe: (problem) => problem,
      onStarted,
      options,
      pollMs: 1,
      threadId: THREAD_ID,
    });

  beforeEach(() => {
    vi.resetAllMocks();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
    useAgentChatStore.setState({ activeThreadId: THREAD_ID });
  });

  it('shows the message at once and the turn when the computer starts it', async () => {
    apiService.sendRemoteMessage.mockResolvedValue(WAITING);
    apiService.getRemoteMessage
      .mockResolvedValueOnce(WAITING)
      .mockResolvedValue(STARTED);

    const sent = send();
    expect(store().messages).toMatchObject([
      { content: 'Plan my week', role: 'user' },
    ]);
    expect(selectActiveRun(store()).runId).not.toBeNull();
    await sent;

    expect(onStarted).toHaveBeenCalledOnce();
    expect(store().composerSeed).toBeNull();
    // The run alone says it is busy: nothing else would end when the turn does.
    expect(selectActiveRun(store()).isGenerating).toBe(false);
  });

  it('gives the message back when the computer does not start it', async () => {
    useAgentChatStore.setState({
      threads: [
        {
          contextVersion: 1,
          createdAt: '2026-12-23T00:00:00.000Z',
          id: THREAD_ID,
          runStatus: 'completed',
          status: AgentThreadStatus.ACTIVE,
          updatedAt: '2026-12-23T00:00:00.000Z',
        },
      ],
    });
    apiService.sendRemoteMessage.mockResolvedValue(WAITING);
    apiService.getRemoteMessage.mockResolvedValue({
      refusal: 'offline',
      status: 'refused',
    });

    const sent = send();
    expect(store().threads[0].runStatus).toBe('running');
    await sent;

    expect(store().threads[0].runStatus).toBe('completed');
    expect(store().messages).toEqual([]);
    expect(formatAgentError(store().error)).toMatchObject({
      summary: 'offline',
      title: 'Message not sent',
    });
    expect(store().composerSeed).toMatchObject({ content: 'Plan my week' });
    expect(selectActiveRun(store()).runId).toBeNull();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it('does not bring back a message the member stopped', async () => {
    apiService.sendRemoteMessage.mockResolvedValue({
      refusal: 'stopped',
      status: 'refused',
    });

    await send();

    expect(store().messages).toEqual([]);
    expect(store().composerSeed).toBeNull();
    expect(store().error).toBeNull();
  });

  it('repeats a send whose answer was lost under the same turn', async () => {
    apiService.sendRemoteMessage
      .mockRejectedValueOnce(new Error('Network error'))
      .mockResolvedValue(STARTED);

    await send();

    const turnIds = apiService.sendRemoteMessage.mock.calls.map(
      ([, input]) => input.turnId,
    );
    expect(turnIds).toHaveLength(2);
    expect(new Set(turnIds).size).toBe(1);
    expect(onStarted).toHaveBeenCalledOnce();
  });

  it('gives the message back at once when the server refuses it', async () => {
    apiService.sendRemoteMessage.mockRejectedValue(
      Object.assign(new Error('Forbidden'), { status: 403 }),
    );

    await send();

    expect(apiService.sendRemoteMessage).toHaveBeenCalledOnce();
    expect(formatAgentError(store().error)).toMatchObject({
      summary: 'failed',
      title: 'Message not sent',
    });
    expect(store().composerSeed).toMatchObject({ content: 'Plan my week' });
  });

  it('leaves the thread the member moved to alone', async () => {
    apiService.sendRemoteMessage.mockImplementation(async () => {
      useAgentChatStore.setState({ activeThreadId: 'thread-2', messages: [] });
      return { refusal: 'busy', status: 'refused' };
    });

    await send();

    expect(store().error).toBeNull();
    expect(store().composerSeed).toMatchObject({ threadId: THREAD_ID });
  });

  it('sends no message with attachments', async () => {
    await send({ attachments: [{ id: 'file-1' }] } as never);

    expect(apiService.sendRemoteMessage).not.toHaveBeenCalled();
    expect(formatAgentError(store().error)).toMatchObject({
      summary: 'attachments',
      title: 'Message not sent',
    });
    expect(store().composerSeed).toMatchObject({ content: 'Plan my week' });
  });
});
