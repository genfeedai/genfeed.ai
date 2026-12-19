// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const history = vi.hoisted(() => ({ entries: [] as string[] }));

function currentUrl(): URL {
  return new URL(history.entries.at(-1) ?? '/', 'https://app.test');
}

vi.mock('next/navigation', () => ({
  usePathname: () => currentUrl().pathname,
  useRouter: () => ({
    push: (target: string) => {
      history.entries.push(target);
    },
    replace: (target: string) => {
      history.entries[history.entries.length - 1] = target;
    },
  }),
  useSearchParams: () => currentUrl().searchParams,
}));

import { useWorkflowCanvasModal } from './use-workflow-canvas-modal';

describe('useWorkflowCanvasModal', () => {
  beforeEach(() => {
    history.entries = ['/acme/moonrise/agent/t1'];
  });

  it('is closed without the parameter', () => {
    const { result } = renderHook(() => useWorkflowCanvasModal());

    expect(result.current.workflowId).toBeNull();
  });

  it('opens with a new history entry and closes by replacing it', () => {
    const { result, rerender } = renderHook(() => useWorkflowCanvasModal());

    act(() => result.current.open('wf-1'));
    rerender();
    expect(history.entries).toEqual([
      '/acme/moonrise/agent/t1',
      '/acme/moonrise/agent/t1?workflow-canvas=wf-1',
    ]);
    expect(result.current.workflowId).toBe('wf-1');

    act(() => result.current.close());
    expect(history.entries).toEqual([
      '/acme/moonrise/agent/t1',
      '/acme/moonrise/agent/t1',
    ]);
  });

  it('closes Settings, Connectors and a result when it opens and keeps the rest', () => {
    history.entries = [
      '/x?connectors=agents&settings=brand%2Fprofile&result=media%3Aa&keep=1',
    ];
    const { result } = renderHook(() => useWorkflowCanvasModal());

    act(() => result.current.open('wf-1'));

    expect(history.entries.at(-1)).toBe('/x?keep=1&workflow-canvas=wf-1');
  });
});
