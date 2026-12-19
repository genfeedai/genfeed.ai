import { type AgentApiService, useAgentChatStore } from '@genfeedai/agent';
import {
  AgentThreadAccessLevel,
  AgentThreadStatus,
} from '@genfeedai/contracts';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgentThreadCollaboration } from './use-agent-thread-collaboration';

const ANA = { avatarUrl: null, name: 'Ana Costa', userId: 'user-ana' };
const membersSpy = vi.fn((isEnabled: boolean) => ({
  members: isEnabled ? [ANA] : [],
  membersById: new Map(isEnabled ? [[ANA.userId, ANA]] : []),
}));

vi.mock('./use-agent-thread-members', () => ({
  useAgentThreadMembers: (isEnabled: boolean) => membersSpy(isEnabled),
}));

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import(
    '../../../tests/next-intl.stub'
  );
  return { useTranslations: translateFromCatalog };
});

const getMessagesPage = vi.fn(async () => ({
  hasMore: false,
  messages: [],
  nextCursor: null,
}));
const acceptAgentTransfer = vi.fn(async () => ({ id: 'transfer-9' }));
const apiService = {
  acceptAgentTransfer,
  getMessagesPage,
} as unknown as AgentApiService;

function openThread(accessLevel?: AgentThreadAccessLevel) {
  useAgentChatStore.setState({
    activeThreadId: 'thread-1',
    messages: [],
    threads: [
      {
        accessLevel,
        contextVersion: 1,
        createdAt: '2026-10-29T08:00:00Z',
        id: 'thread-1',
        status: AgentThreadStatus.ACTIVE,
        updatedAt: '2026-10-29T08:00:00Z',
        userId: ANA.userId,
      },
    ],
  });
  return renderHook(() => useAgentThreadCollaboration(apiService, 'thread-1'))
    .result;
}

describe('useAgentThreadCollaboration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
  });

  it('names the owner a viewer has to ask, and only a viewer', () => {
    expect(
      openThread(AgentThreadAccessLevel.VIEW).current.viewOnlyNotice,
    ).toMatch(/Ask Ana Costa for/);
    expect(
      openThread(AgentThreadAccessLevel.COLLABORATE).current.viewOnlyNotice,
    ).toBeNull();
    expect(
      openThread(AgentThreadAccessLevel.OWNER).current.viewOnlyNotice,
    ).toBeNull();
  });

  it('reads the roster only once someone else is in the thread', () => {
    const result = openThread(AgentThreadAccessLevel.OWNER);
    expect(membersSpy).toHaveBeenLastCalledWith(false);
    expect(result.current.authors.isShared).toBe(false);

    const message = {
      content: 'Hi',
      createdAt: '2026-10-29T08:01:00Z',
      role: 'user' as const,
      threadId: 'thread-1',
    };
    act(() =>
      useAgentChatStore.setState({
        messages: [
          { ...message, id: 'm1', userId: 'user-me' },
          { ...message, id: 'm2', userId: ANA.userId },
        ],
      }),
    );

    expect(membersSpy).toHaveBeenLastCalledWith(true);
    expect(result.current.authors.authorOf(ANA.userId)?.name).toBe('Ana Costa');
  });

  it('shows the turn an accepted hand-off started', async () => {
    const result = openThread(AgentThreadAccessLevel.OWNER);

    await act(() => result.current.handoff.accept('transfer-9'));

    expect(acceptAgentTransfer).toHaveBeenCalledWith('transfer-9');
    expect(getMessagesPage).toHaveBeenCalledWith(
      'thread-1',
      expect.objectContaining({ limit: expect.any(Number) }),
    );
  });
});
