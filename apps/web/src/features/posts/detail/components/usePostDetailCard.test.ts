import { PageScope } from '@genfeedai/contracts';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { usePostDetailCard } from '@/features/posts/detail/components/usePostDetailCard';

vi.mock(
  '@genfeedai/contexts/providers/global-modals/global-modals.hooks',
  () => ({ useConfirmModal: () => ({ openConfirm: vi.fn() }) }),
);

function setup(description: string) {
  const currentDescriptionsRef = { current: new Map<string, string>() };
  const currentLabelsRef = { current: new Map<string, string>() };
  const lastSavedDescriptionsRef = { current: new Map<string, string>() };
  const autoSaveTimeoutsRef = {
    current: new Map<string, NodeJS.Timeout>(),
  };
  const render = (post: { description: string; id: string; label: string }) =>
    usePostDetailCard({
      autoSaveTimeoutsRef,
      currentDescriptionsRef,
      currentLabelsRef,
      descriptionValue: '',
      getPostsService: vi.fn(),
      index: 0,
      lastSavedDescriptionsRef,
      notificationsService: {} as never,
      onDeleteChild: undefined,
      onUpdateChild: vi.fn(),
      performAutoSaveForPost: vi.fn(),
      platform: 'twitter' as never,
      post: post as never,
      scope: PageScope.BRAND,
    });
  return {
    currentDescriptionsRef,
    currentLabelsRef,
    hook: renderHook((post) => render(post), {
      initialProps: { description, id: 'post-1', label: 'Title' },
    }),
  };
}

describe('usePostDetailCard', () => {
  it('records the text of a post the tracking maps have not seen', () => {
    const { currentDescriptionsRef, currentLabelsRef } = setup('Hello');

    expect(currentDescriptionsRef.current.get('post-1')).toBe('Hello');
    expect(currentLabelsRef.current.get('post-1')).toBe('Title');
  });

  it('keeps typed text when the saved copy of the post comes back different', () => {
    const { currentDescriptionsRef, currentLabelsRef, hook } = setup('Hello');
    currentDescriptionsRef.current.set('post-1', 'Hello world');
    currentLabelsRef.current.set('post-1', 'Title typed');

    hook.rerender({ description: 'Hello', id: 'post-1', label: 'Title' });
    hook.rerender({ description: 'Hello wor', id: 'post-1', label: 'Titl' });

    expect(currentDescriptionsRef.current.get('post-1')).toBe('Hello world');
    expect(currentLabelsRef.current.get('post-1')).toBe('Title typed');
  });
});
