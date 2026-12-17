import { Platform } from '@genfeedai/contracts';
import type { PostDraftGenerationResult } from '@genfeedai/contracts/interfaces';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/contexts/auth-context', () => {
  const getToken = vi.fn().mockResolvedValue('test-token');
  return { useMobileAuth: () => ({ getToken }) };
});
vi.mock('@/services/api/request-scope', () => ({
  loadRequestScope: vi
    .fn()
    .mockResolvedValue({ brandId: 'brand-1', organizationId: 'org-1' }),
}));
vi.mock('@/services/api/posts.service', () => ({
  postsService: { generateDraft: vi.fn() },
}));

import { usePostDraft } from '@/hooks/use-post-draft';
import { ApiRequestError } from '@/services/api/base-http.service';
import { postsService } from '@/services/api/posts.service';

const generateDraft = vi.mocked(postsService.generateDraft);
const input = { platform: Platform.LINKEDIN, prompt: 'Launch day' };
const saved = {
  description: 'We shipped.',
  postId: 'post-1',
} as PostDraftGenerationResult;

function sentKeys(): string[] {
  return generateDraft.mock.calls.map(([, request]) => request.requestKey);
}

describe('usePostDraft', () => {
  beforeEach(() => {
    generateDraft.mockReset();
  });

  it.each([
    new TypeError('Network request failed'),
    new ApiRequestError(504, 'Timed out'),
    new ApiRequestError(409, 'Busy', 'branded_generation_in_progress'),
  ])('picks up the same draft after %s', async (error) => {
    generateDraft.mockRejectedValueOnce(error).mockResolvedValueOnce(saved);
    const { result } = renderHook(() => usePostDraft());

    await act(() => result.current.generate(input));
    expect(result.current.error).not.toBeNull();
    await act(() => result.current.generate(input));

    const [first, second] = sentKeys();
    expect(second).toBe(first);
    expect(result.current.draft).toEqual(saved);
    expect(result.current.error).toBeNull();
  });

  it('asks for a new draft when the prompt changed', async () => {
    generateDraft
      .mockRejectedValueOnce(new TypeError('Network request failed'))
      .mockResolvedValueOnce(saved);
    const { result } = renderHook(() => usePostDraft());

    await act(() => result.current.generate(input));
    await act(() => result.current.generate({ ...input, prompt: 'Other' }));

    const [first, second] = sentKeys();
    expect(second).not.toBe(first);
  });

  it('asks for a new draft after a refusal and after a success', async () => {
    generateDraft
      .mockRejectedValueOnce(new ApiRequestError(402, 'Not enough credits'))
      .mockResolvedValue(saved);
    const { result } = renderHook(() => usePostDraft());

    await act(() => result.current.generate(input));
    expect(result.current.error?.message).toBe('Not enough credits');
    await act(() => result.current.generate(input));
    await act(() => result.current.generate(input));

    expect(new Set(sentKeys()).size).toBe(3);
  });

  it('puts the reason a draft was stopped in plain words', async () => {
    generateDraft.mockRejectedValue(
      new ApiRequestError(
        422,
        'Branded generation stopped: channel_limit_exceeded',
      ),
    );
    const { result } = renderHook(() => usePostDraft());
    await act(() => result.current.generate(input));

    expect(result.current.error?.message).toBe(
      'The draft was stopped: channel limit exceeded.',
    );
  });
});
