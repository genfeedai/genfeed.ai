import type { IReleaseGroup } from '@genfeedai/contracts/interfaces';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useCalendarSelectionUrl } from './use-calendar-selection-url';

const navigation = vi.hoisted(() => ({ search: '' }));

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

const releases = [{ id: 'release-1' }, { id: 'release-2' }] as IReleaseGroup[];

function setUrl(search: string) {
  navigation.search = search;
  window.history.replaceState(
    null,
    '',
    `/shop/main/publishing/calendar${search}`,
  );
}

function renderSelection(
  initial: { isLoading?: boolean; selected?: string | null } = {},
) {
  const setSelectedReleaseId = vi.fn();
  const view = renderHook(
    (props: { isLoading: boolean; selected: string | null }) =>
      useCalendarSelectionUrl({
        isLoading: props.isLoading,
        releases,
        selectedReleaseId: props.selected,
        setSelectedReleaseId,
      }),
    {
      initialProps: {
        isLoading: initial.isLoading ?? false,
        selected: initial.selected ?? null,
      },
    },
  );
  return { ...view, setSelectedReleaseId };
}

describe('useCalendarSelectionUrl', () => {
  beforeEach(() => setUrl(''));
  afterEach(() => setUrl(''));

  it('opens the post a link names once the calendar has loaded', () => {
    setUrl('?post=release-2');
    const { setSelectedReleaseId, rerender } = renderSelection({
      isLoading: true,
    });
    expect(setSelectedReleaseId).not.toHaveBeenCalled();

    rerender({ isLoading: false, selected: null });

    expect(setSelectedReleaseId).toHaveBeenCalledWith('release-2');
  });

  it('leaves the parameter alone when the post is not in the loaded week', () => {
    setUrl('?post=release-9');
    const { setSelectedReleaseId } = renderSelection();

    expect(setSelectedReleaseId).not.toHaveBeenCalled();
    expect(window.location.search).toBe('?post=release-9');
  });

  it('writes the open post into the URL and keeps the other parameters', () => {
    setUrl('?status=scheduled');
    const { rerender } = renderSelection();

    rerender({ isLoading: false, selected: 'release-1' });
    expect(new URLSearchParams(window.location.search).get('post')).toBe(
      'release-1',
    );
    expect(new URLSearchParams(window.location.search).get('status')).toBe(
      'scheduled',
    );

    rerender({ isLoading: false, selected: null });
    expect(window.location.search).toBe('?status=scheduled');
  });

  it('does not write a history entry', () => {
    const before = window.history.length;
    const { rerender } = renderSelection();

    act(() => rerender({ isLoading: false, selected: 'release-1' }));

    expect(window.history.length).toBe(before);
  });
});
