import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useCrumbHref } from './use-crumb-href';

vi.mock('@hooks/navigation/use-org-url', () => ({
  useOrgUrl: () => ({ href: (path: string) => `/acme/moonrise${path}` }),
}));

describe('useCrumbHref', () => {
  it.each([
    ['/workspace/tasks', '/acme/moonrise/workspace/tasks'],
    ['/administration', '/acme/moonrise/administration'],
    ['/admin', '/admin'],
    ['/admin/content/posts', '/admin/content/posts'],
  ])('links %s to %s', (path, expected) => {
    const { result } = renderHook(() => useCrumbHref());

    expect(result.current(path)).toBe(expected);
  });
});
