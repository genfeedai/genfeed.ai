import { useAgentChoiceModels } from '@genfeedai/agent/hooks/use-agent-choice-models';
import type { AgentApiService } from '@genfeedai/agent/services/agent-api.service';
import { ModelCategory } from '@genfeedai/contracts';
import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const brandState = vi.hoisted(() => ({
  organizationId: 'org-1',
  settings: { enabledModelIds: ['writer', 'reader'] },
  settingsLoading: false,
}));

vi.mock('@genfeedai/contexts/user/brand-context/brand-context', () => ({
  useBrand: () => brandState,
}));
vi.mock('@genfeedai/services/core/logger.service', () => ({
  logger: { error: vi.fn() },
}));

describe('useAgentChoiceModels', () => {
  it('offers no image-reading model for a conversation', async () => {
    const apiService = {
      getModels: vi.fn().mockResolvedValue([
        { category: ModelCategory.TEXT, id: 'writer', key: 'vendor/writer' },
        {
          capabilities: ['brand-ocr'],
          category: ModelCategory.TEXT,
          id: 'reader',
          key: 'vendor/ocr',
        },
      ]),
    } as unknown as AgentApiService;
    const { result } = renderHook(() => useAgentChoiceModels({ apiService }));

    act(() => result.current.load('conversation'));

    await waitFor(() =>
      expect(result.current.getModels('conversation').isLoading).toBe(false),
    );
    expect(
      result.current.getModels('conversation').models.map(({ key }) => key),
    ).toEqual(['vendor/writer']);
  });
});
