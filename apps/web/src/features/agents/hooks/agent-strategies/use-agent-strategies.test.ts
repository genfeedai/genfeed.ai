// @vitest-environment jsdom

import { createQueryWrapper } from '@hooks/tests/query-wrapper';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useAgentStrategies } from './use-agent-strategies';

const mockList = vi.fn();

vi.mock('@hooks/auth/use-auth-identity/use-auth-identity', () => ({
  useAuthIdentity: () => ({ getToken: vi.fn().mockResolvedValue('token') }),
}));

vi.mock('@helpers/auth/auth.helper', () => ({
  resolveAuthToken: vi.fn().mockResolvedValue('token'),
}));

vi.mock('@genfeedai/services/automation/agent-strategies.service', () => ({
  AgentStrategiesService: {
    getInstance: vi.fn(() => ({ findAllPage: vi.fn(), list: mockList })),
  },
}));

describe('useAgentStrategies', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockList.mockResolvedValue([]);
  });

  it('reports loading while the read is held until the scope is ready', async () => {
    const { result } = renderHook(
      () => useAgentStrategies({ enabled: false }),
      { wrapper: createQueryWrapper() },
    );

    expect(result.current.isLoading).toBe(true);
    expect(result.current.strategies).toEqual([]);
    expect(mockList).not.toHaveBeenCalled();
  });

  it('settles to an empty list once the read resolves', async () => {
    const { result } = renderHook(() => useAgentStrategies(), {
      wrapper: createQueryWrapper(),
    });

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.strategies).toEqual([]);
  });
});
