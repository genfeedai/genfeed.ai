// @vitest-environment jsdom
import { useIsPageLoaded } from '@genfeedai/hooks/ui/use-is-page-loaded/use-is-page-loaded';
import { act, renderHook } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.restoreAllMocks();
});

it('turns true when the page has loaded', () => {
  const readyState = vi
    .spyOn(document, 'readyState', 'get')
    .mockReturnValue('interactive');
  const { result } = renderHook(() => useIsPageLoaded());
  expect(result.current).toBe(false);

  readyState.mockReturnValue('complete');
  act(() => {
    window.dispatchEvent(new Event('load'));
  });
  expect(result.current).toBe(true);
});
