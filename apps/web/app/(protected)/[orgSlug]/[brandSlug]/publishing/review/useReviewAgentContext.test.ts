import { useAgentChatStore } from '@genfeedai/agent';
import { TurboRunItemStatus } from '@genfeedai/contracts';
import type { ITurboRunItem } from '@genfeedai/contracts/interfaces';
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useReviewAgentContext } from './useReviewAgentContext';

vi.mock('next-intl', async () => {
  const { translateFromCatalog } = await import('@app-tests/next-intl.stub');
  return { useTranslations: translateFromCatalog };
});

vi.mock('next/navigation', () => ({
  usePathname: () => '/acme/brand/publishing/review',
}));

const covers = () =>
  useAgentChatStore
    .getState()
    .pageContext?.suggestedActions?.map((action) =>
      action.thumbnailUrl?.split('/starters/agent/').at(1),
    );

describe('useReviewAgentContext', () => {
  beforeEach(() => {
    useAgentChatStore.setState(useAgentChatStore.getInitialState(), true);
  });

  it.each([
    [
      TurboRunItemStatus.COMPLETED,
      ['ready-check.webp', 'edit.webp', 'compare.webp', 'write.webp'],
    ],
    [TurboRunItemStatus.PROCESSING, ['write.webp']],
  ])('gives every suggestion about a %s piece a cover', (status, expected) => {
    const item = {
      caption: 'Our new drop is live',
      format: 'post',
      id: 'item-1',
      status,
    } as ITurboRunItem;

    renderHook(() => useReviewAgentContext(item));

    expect(covers()).toEqual(expected);
  });
});
