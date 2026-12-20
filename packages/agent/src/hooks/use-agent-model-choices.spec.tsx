import { useAgentModelChoices } from '@genfeedai/agent/hooks/use-agent-model-choices';
import type { AgentThread } from '@genfeedai/agent/models/agent-chat.model';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { useAgentChatStore } from '@genfeedai/agent/stores/agent-chat.store';
import { AgentThreadStatus } from '@genfeedai/contracts';
import type { ModelChoices } from '@genfeedai/contracts/constants/generation-choices.constant';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';

const HD = { choiceId: 'hd', modelKey: '' } as const;
const DRAFT = { choiceId: 'draft', modelKey: '' } as const;
const AUTO = { choiceId: '', modelKey: '' } as const;

const thread = (id: string, modelChoices?: ModelChoices): AgentThread => ({
  contextVersion: 1,
  createdAt: '2026-12-01T00:00:00.000Z',
  id,
  modelChoices,
  status: AgentThreadStatus.ACTIVE,
  updatedAt: '2026-12-01T00:00:00.000Z',
});

/** A server that keeps what it is sent, unless told to refuse. */
function createServer() {
  const saved: Record<string, ModelChoices | undefined> = {};
  const server = { isRefusing: false, saved };
  const updateThread = async (
    id: string,
    { modelChoices }: { modelChoices?: ModelChoices },
  ) => {
    if (server.isRefusing) {
      throw new Error('offline');
    }
    saved[id] = modelChoices;
    return thread(id, modelChoices);
  };
  return {
    apiService: { updateThread } as unknown as AgentApiService,
    server,
  };
}

const choicesOf = (id: string) =>
  useAgentChatStore.getState().threads.find((item) => item.id === id)
    ?.modelChoices;

describe('useAgentModelChoices', () => {
  beforeEach(() => {
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
  });

  it('keeps picks in the draft until a conversation exists', async () => {
    const { apiService, server } = createServer();
    const { result } = renderHook(() => useAgentModelChoices({ apiService }));

    await act(async () => result.current.onModelChoiceChange('image', HD));
    await act(async () => result.current.onModelChoiceChange('video', DRAFT));

    expect(result.current.modelChoices).toEqual({ image: HD, video: DRAFT });
    expect(server.saved).toEqual({});
  });

  it('saves a pick on the open conversation only', async () => {
    useAgentChatStore.setState({
      activeThreadId: 'a',
      threads: [thread('a', { video: DRAFT }), thread('b')],
    });
    const { apiService, server } = createServer();
    const { result } = renderHook(() => useAgentModelChoices({ apiService }));

    await act(async () => result.current.onModelChoiceChange('image', HD));

    expect(server.saved).toEqual({ a: { image: HD, video: DRAFT } });
    expect(result.current.modelChoices).toEqual({ image: HD, video: DRAFT });
    expect(choicesOf('b')).toBeUndefined();
  });

  it('removes the entry when a type goes back to Auto', async () => {
    useAgentChatStore.setState({
      activeThreadId: 'a',
      threads: [thread('a', { image: HD, video: DRAFT })],
    });
    const { apiService, server } = createServer();
    const { result } = renderHook(() => useAgentModelChoices({ apiService }));

    await act(async () => result.current.onModelChoiceChange('image', AUTO));

    expect(server.saved).toEqual({ a: { video: DRAFT } });
  });

  it('keeps both picks made in quick succession', async () => {
    useAgentChatStore.setState({ activeThreadId: 'a', threads: [thread('a')] });
    const { apiService, server } = createServer();
    const { result } = renderHook(() => useAgentModelChoices({ apiService }));

    await act(async () => {
      result.current.onModelChoiceChange('image', HD);
      result.current.onModelChoiceChange('video', DRAFT);
    });

    expect(server.saved).toEqual({ a: { image: HD, video: DRAFT } });
    expect(choicesOf('a')).toEqual({ image: HD, video: DRAFT });
  });

  it('goes back to what is saved, and says so, when saving fails', async () => {
    useAgentChatStore.setState({
      activeThreadId: 'a',
      threads: [thread('a', { image: HD })],
    });
    const { apiService, server } = createServer();
    server.isRefusing = true;
    const { result } = renderHook(() => useAgentModelChoices({ apiService }));

    await act(async () => {
      result.current.onModelChoiceChange('image', DRAFT);
      result.current.onModelChoiceChange('video', DRAFT);
    });

    expect(choicesOf('a')).toEqual({ image: HD });
    expect(result.current.updateFailure).toBe('failed');
  });
});
